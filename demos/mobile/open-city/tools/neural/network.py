"""The network and what is around it: exactly what src/gpu/neural/ does on the GPU, written with PyTorch.

It works at half the size of what is drawn (a quarter of the picture that is made): it looks at the new frame, at the
picture before moved to where things are now, and at what it wrote for itself. It never draws anything: it tells, for each
pixel, how to add the new samples up, how much of the picture before is still true and how much of the new one to take.
"""
import torch
import torch.nn as nn
import torch.nn.functional as F

LUM = (0.2126, 0.7152, 0.0722)
FEATURES, STATE, PER_PIXEL = 12, 4, 8
# How many channels at each size of the picture; split: a layer looks around in each channel alone, then mixes them. That is
# a quarter of the work, for a phone
SIZES = {"small": (16, 32, 64, True), "large": (16, 32, 48, False)}


def lum(c):
    return c[:, 0:1] * LUM[0] + c[:, 1:2] * LUM[1] + c[:, 2:3] * LUM[2]


def tone(c, e):
    c = c * e
    return c / (1 + lum(c))


def untone(t, e):
    return t / (1 - lum(t)).clamp_min(0.004) / e


def seen(t):
    """The root of the tone: close to what is seen"""
    return t.clamp_min(1e-6).sqrt()


def ycc(c):
    r, g, b = c[:, 0:1], c[:, 1:2], c[:, 2:3]
    return torch.cat([r * 0.25 + g * 0.5 + b * 0.25, (r - b) * 0.5, g * 0.5 - (r + b) * 0.25], 1)


def rgb(c):
    t = c[:, 0:1] - c[:, 2:3]
    return torch.cat([t + c[:, 1:2], c[:, 0:1] + c[:, 2:3], t - c[:, 1:2]], 1)


def texels(x, ix, iy):
    """x at whole texels (B, H', W'), repeated past its edges"""
    b, c, h, w = x.shape
    i = (iy.clamp(0, h - 1) * w + ix.clamp(0, w - 1)).int() + torch.arange(b, device=x.device, dtype=torch.int32).view(-1, 1, 1) * (h * w)
    return x.permute(0, 2, 3, 1).reshape(-1, c).index_select(0, i.view(-1)).view(b, *ix.shape[1:], c).permute(0, 3, 1, 2)


def squares(x):
    """Each texel with the ones on its right, under it and across, after a row and a column repeated: for bilinear()"""
    p = F.pad(x, (1, 1, 1, 1), mode="replicate")
    return torch.cat([p[:, :, :-1, :-1], p[:, :, :-1, 1:], p[:, :, 1:, :-1], p[:, :, 1:, 1:]], 1)


def bilinear(x, px, py, four=None):
    """x at a place in texels, the center of the first one being at 0.5; four: squares(x), when it's read several times"""
    _, _, h, w = x.shape
    px, py = px.clamp(0.5, w - 0.5), py.clamp(0.5, h - 0.5)
    fx, fy = px - 0.5, py - 0.5
    x0, y0 = fx.floor(), fy.floor()
    fx, fy = (fx - x0).unsqueeze(1), (fy - y0).unsqueeze(1)
    a, b, c, d = texels(squares(x) if four is None else four, x0 + 1, y0 + 1).chunk(4, 1)
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def catmull(x, px, py):
    """Catmull-Rom in five bilinear reads, as the shader does"""
    cx, cy = (px - 0.5).floor() + 0.5, (py - 0.5).floor() + 0.5
    fx, fy = px - cx, py - cy

    def weights(f):
        return f * (-0.5 + f * (1 - 0.5 * f)), 1 + f * f * (-2.5 + 1.5 * f), f * (0.5 + f * (2 - 1.5 * f)), f * f * (-0.5 + 0.5 * f)
    a0, a1, a2, a3 = weights(fx)
    b0, b1, b2, b3 = weights(fy)
    a12, b12 = a1 + a2, b1 + b2
    mx, my = cx + a2 / a12, cy + b2 / b12
    out, total, four = 0, 0, squares(x)
    for qx, qy, w in ((mx, cy - 1, a12 * b0), (cx - 1, my, a0 * b12), (mx, my, a12 * b12), (cx + 2, my, a3 * b12), (mx, cy + 2, a12 * b3)):
        out = out + bilinear(x, qx, qy, four) * w.unsqueeze(1)
        total = total + w.unsqueeze(1)
    return (out / total).clamp_min(0)


def grid(b, h, w, device):
    y, x = torch.meshgrid(torch.arange(h, device=device, dtype=torch.float32), torch.arange(w, device=device, dtype=torch.float32), indexing="ij")
    return x.expand(b, h, w), y.expand(b, h, w)


def around(x):
    """The 9 pixels around each one, repeated past the edges: (B, C, 9, H, W), rows first"""
    b, c, h, w = x.shape
    p = F.pad(x, (1, 1, 1, 1), mode="replicate")
    return torch.stack([p[:, :, j:j + h, i:i + w] for j in range(3) for i in range(3)], 2)


class Network(nn.Module):
    def __init__(self, size="small"):
        super().__init__()
        a, b, c, split = SIZES[size]

        def conv(i, o, stride=1):
            if not split:
                return nn.Conv2d(i, o, 3, stride=stride, padding=1)
            return nn.Sequential(nn.Conv2d(i, i, 3, stride=stride, padding=1, groups=i, bias=False), nn.Conv2d(i, o, 1))
        self.size = size
        self.enter, self.a0 = nn.Conv2d(FEATURES * 4 + STATE + 4, a, 1), conv(a, a)
        self.down1, self.a1 = conv(a, b, 2), conv(b, b)
        self.down2, self.a2, self.b2 = conv(b, c, 2), conv(c, c), conv(c, c)
        self.up1, self.b1 = nn.Conv2d(c, b, 1), conv(b, b)
        self.up0, self.b0 = nn.Conv2d(b, a, 1), conv(a, a)
        self.leave = nn.Conv2d(a, PER_PIXEL * 4 + STATE, 1)
        with torch.no_grad():
            self.leave.weight.mul_(0.1)
            self.leave.bias.zero_()

    def forward(self, x):
        # The padding is zeros, as reads out of a buffer are made to be
        a = F.relu(self.a0(F.relu(self.enter(x))))
        b = F.relu(self.a1(F.relu(self.down1(a))))
        c = F.relu(self.b2(F.relu(self.a2(F.relu(self.down2(b))))))
        double = lambda t: t.repeat_interleave(2, 2).repeat_interleave(2, 3)
        b = F.relu(self.b1(F.relu(self.up1(double(c)) + b)))
        a = F.relu(self.b0(F.relu(self.up0(double(b)) + a)))
        return self.leave(a)


class Reconstruction(nn.Module):
    """One frame: what was drawn (B, 3, h, w), the movement in pixels of it, the depth, where it looked in its pixels"""

    def __init__(self, size="small"):
        super().__init__()
        self.net = Network(size)

    def forward(self, color, velocity, depth, jitter, exposure, before):
        b, _, h, w = color.shape
        gx, gy = grid(b, h, w, color.device)
        # Moves as the closest thing around does
        near = around(depth)
        best = near.argmax(2, keepdim=True)
        vel = around(velocity).gather(2, best.expand(-1, 2, -1, -1, -1)).squeeze(2)
        now = ycc(seen(tone(color, exposure)))
        vx, vy = vel[:, 0], vel[:, 1]
        big = lambda t: t.repeat_interleave(2, 1).repeat_interleave(2, 2)
        hx, hy = grid(b, h * 2, w * 2, color.device)
        px, py = hx + 0.5 - 2 * big(vx), hy + 0.5 - 2 * big(vy)
        far = (near.amax(2) + 1e-4) / (near.amin(2) + 1e-4)
        if before is None:
            history, state = color.new_zeros(b, 4, h * 2, w * 2), color.new_zeros(b, STATE, h // 2, w // 2)
            valid = color.new_zeros(b, 1, h, w)
        else:
            history, state = before
            qx, qy = gx + 0.5 - vx, gy + 0.5 - vy
            valid = ((qx >= 0) & (qy >= 0) & (qx <= w) & (qy <= h)).float().unsqueeze(1)
        soft = bilinear(history, px, py)
        depth_before = bilinear(history[:, 3:4], (gx + 0.5 - vx) * 2, (gy + 0.5 - vy) * 2)
        was = F.pixel_unshuffle(rgb_to_seen(soft[:, :3], exposure), 2)       # (B, 12, h, w): Y of the 4, Co of the 4, Cg of the 4
        was_y = was[:, 0:4] * valid + now[:, 0:1] * (1 - valid)
        was_c = torch.cat([was[:, 4:8].mean(1, True), was[:, 8:12].mean(1, True)], 1) * valid + now[:, 1:3] * (1 - valid)
        hidden = torch.log2((depth_before + 1e-4) / (depth + 1e-4)).clamp(-1, 1) * valid + (1 - valid)
        features = torch.cat([
            now[:, 0:1] - 0.5, now[:, 1:3] * 2, was_y - now[:, 0:1], (was_c - now[:, 1:3]) * 2, hidden,
            (torch.sqrt(vx * vx + vy * vy) / 8).clamp_max(1).unsqueeze(1), torch.log2(far).clamp(0, 1)
        ], 1)
        lx, ly = grid(b, h // 2, w // 2, color.device)
        mine = bilinear(state, lx + 0.5 - vx[:, ::2, ::2] / 2, ly + 0.5 - vy[:, ::2, ::2] / 2) * valid[:, :, ::2, ::2]
        one = torch.ones_like(mine[:, :1])
        whole = torch.cat([unshuffle(features), mine, one * jitter[:, 0].view(-1, 1, 1, 1), one * jitter[:, 1].view(-1, 1, 1, 1), one * torch.log2(exposure) * 0.25, one], 1)
        told = self.net(whole)
        return self.add_up(told, color, depth, jitter, exposure, history, valid, px, py)

    @staticmethod
    def add_up(told, color, depth, jitter, exposure, history, valid, px, py):
        b, _, h, w = color.shape
        k = shuffle(told[:, :PER_PIXEL * 4], PER_PIXEL)
        state = torch.tanh(told[:, PER_PIXEL * 4:])
        big = lambda t: t.repeat_interleave(2, 2).repeat_interleave(2, 3)
        # The samples around: each pixel of the picture looks at the 9 that are around its place
        hx, hy = grid(b, h * 2, w * 2, color.device)
        x, y = (hx + 0.5) / 2 + jitter[:, 0].view(-1, 1, 1), (hy + 0.5) / 2 + jitter[:, 1].view(-1, 1, 1)
        cx, cy = x.floor(), y.floor()
        t = tone(color, exposure)
        n = ycc(t)
        l1, l2, l3 = F.softplus(big(k[:, 0:1]) + 1.2), F.softplus(big(k[:, 1:2]) + 1.2), big(k[:, 2:3])
        # The 9 at once: past the edges of a part they aren't the ones of the shader, which has the whole picture
        nine = texels(around(n).flatten(1, 2), cx, cy).unflatten(1, (3, 9))
        step = torch.arange(-1.0, 2.0, device=color.device)
        dx = (cx + 0.5 - x)[:, None, None] + step.repeat(3).view(1, 1, 9, 1, 1)
        dy = (cy + 0.5 - y)[:, None, None] + step.repeat_interleave(3).view(1, 1, 9, 1, 1)
        u, v = l1.unsqueeze(2) * dx + l3.unsqueeze(2) * dy, l2.unsqueeze(2) * dy
        g = torch.exp(-(u * u + v * v)) + 1e-4
        now = (nine * g).sum(2) / g.sum(2)
        m1, m2 = nine.sum(2), (nine * nine).sum(2)
        mean = m1 / 9
        room = (m2 / 9 - mean * mean).clamp_min(1e-8).sqrt() * 1.25 + 0.002
        was = ycc(tone(catmull(history[:, :3], px, py), exposure))
        off = was - mean
        over = (off / room).abs().amax(1, True).clamp_min(1)
        was = torch.lerp(was, mean + off / over, torch.sigmoid(big(k[:, 3:4])))
        taken = torch.sigmoid(F.pixel_shuffle(k[:, 4:8], 2) - 2) * big(valid) + 1 - big(valid)
        picture = rgb(torch.lerp(was, now, taken)).clamp(0, 0.996)
        return picture, (torch.cat([untone(picture, exposure), big(depth)], 1), state)


def rgb_to_seen(c, e):
    return ycc(seen(tone(c, e)))


def unshuffle(x):
    """(B, C, h, w) to (B, 4 C, h/2, w/2): the first pixel's channels, then the ones of the pixel on its right..."""
    return torch.cat([x[:, :, j::2, i::2] for j in (0, 1) for i in (0, 1)], 1)


def shuffle(x, channels):
    b, _, h, w = x.shape
    out = x.new_zeros(b, channels, h * 2, w * 2)
    for n, (j, i) in enumerate(((0, 0), (0, 1), (1, 0), (1, 1))):
        out[:, :, j::2, i::2] = x[:, n * channels:(n + 1) * channels]
    return out

/*
 * The signs of the city: a picture of 2 columns of 16, drawn with the 2D canvas. Red is what is lit (the letters),
 * green the glow around them and the tube of the border.
 */

export const HOTELS = ["CORALINA", "MARISOL", "PALMERA", "HOTEL AZUL", "ESTRELLA", "PELICAN", "SOLANA", "BAHIA", "NEPTUNA", "CASA FLORA", "LUCERO", "THE REEF"] as const;
export const SHOPS = [
    "CAFE LUNA", "HELADO", "SURF & SOL", "FARMACIA", "VINYL", "NOODLES", "PIZZERIA", "TROPICO", "MERCADO", "CINE PLAZA",
    "TACOS", "LAUNDRY", "BOOKS", "ARCADE", "RUM & REEF", "GELATO", "MOTEL", "GARAGE", "RADIO SOL", "BAKERY"
] as const;

const FONTS = ["Futura, sans-serif", "Snell Roundhand, cursive", "Avenir Next, sans-serif", "Didot, serif"];
const WIDTH = 512, HEIGHT = 128;

export function drawSigns(): Canvas {
    const canvas = new Canvas(WIDTH * 2, HEIGHT * 16);
    canvas.setSurfaceSize(WIDTH * 2, HEIGHT * 16);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, WIDTH * 2, HEIGHT * 16);
    [...HOTELS, ...SHOPS].forEach((name, i) => drawSign(ctx, name, i));
    return canvas;
}

function drawSign(ctx: CanvasRenderingContext2D, name: string, i: number): void {
    const x = (i % 2) * WIDTH, y = Math.floor(i / 2) * HEIGHT, style = i % 3;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, WIDTH, HEIGHT);
    ctx.clip();
    /* Additive: red and green are two pictures */
    ctx.globalCompositeOperation = "lighter";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let size = 84;
    const font = (): string => `bold ${size}px ${FONTS[i % FONTS.length]}`;
    ctx.font = font();
    while (size > 30 && ctx.measureText(name).width > WIDTH - 70) {
        size -= 4;
        ctx.font = font();
    }
    const cx = x + WIDTH / 2, cy = y + HEIGHT / 2 + 3;
    for (const blur of [26, 12]) {
        ctx.shadowColor = "#0f0";
        ctx.shadowBlur = blur;
        ctx.fillStyle = "#070";
        ctx.fillText(name, cx, cy);
    }
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#f00";
    ctx.fillText(name, cx, cy);
    if (style) {
        ctx.strokeStyle = style == 1 ? "#0f0" : "#0a0";
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.roundRect(x + 10, y + 10, WIDTH - 20, HEIGHT - 20, style == 1 ? 44 : 8);
        ctx.stroke();
    }
    ctx.restore();
}

/*
 * The two skeletons. A clip moves 22 joints, whatever it was captured with; a body has 89 bones: the same ones, with
 * what follows them (the twist of the forearms and of the thighs, the fingers, the jaw, the eyes).
 *
 * A rotation is always told from the T pose, along the axes of the person (x to the left, y up, z forward): 0 for
 * every joint is somebody standing with the arms out. So a clip goes from a skeleton to another without a word about
 * the axes their bones had.
 */

export enum Joint {
    Hips, Spine, Spine1, Chest, Neck, Head,
    ClavicleL, ArmL, ForearmL, HandL, ClavicleR, ArmR, ForearmR, HandR,
    ThighL, CalfL, FootL, ToeL, ThighR, CalfR, FootR, ToeR
}

export const JOINTS = 22;

export const JOINT_PARENT: readonly number[] = [
    -1, Joint.Hips, Joint.Spine, Joint.Spine1, Joint.Chest, Joint.Neck,
    Joint.Chest, Joint.ClavicleL, Joint.ArmL, Joint.ForearmL, Joint.Chest, Joint.ClavicleR, Joint.ArmR, Joint.ForearmR,
    Joint.Hips, Joint.ThighL, Joint.CalfL, Joint.FootL, Joint.Hips, Joint.ThighR, Joint.CalfR, Joint.FootR
];

/* The other side of each joint, to play a clip in a mirror */
export const JOINT_MIRROR: readonly number[] = [0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 6, 7, 8, 9, 18, 19, 20, 21, 14, 15, 16, 17];

/* Somebody of 1.72 m in the T pose: what the clips are measured with */
export const T_POSE: readonly (readonly [number, number, number])[] = [
    [0, 0.93, 0], [0, 1.03, -0.01], [0, 1.14, -0.018], [0, 1.26, -0.018], [0, 1.45, -0.022], [0, 1.55, 0.002],
    [0.025, 1.40, 0.005], [0.17, 1.41, -0.022], [0.44, 1.41, -0.024], [0.69, 1.41, -0.020],
    [-0.025, 1.40, 0.005], [-0.17, 1.41, -0.022], [-0.44, 1.41, -0.024], [-0.69, 1.41, -0.020],
    [0.09, 0.90, 0], [0.092, 0.485, 0.004], [0.094, 0.082, -0.028], [0.100, 0.022, 0.108],
    [-0.09, 0.90, 0], [-0.092, 0.485, 0.004], [-0.094, 0.082, -0.028], [-0.100, 0.022, 0.108]
];

/* The bones of a body. The ones of a side are together, the left ones first */
export enum Bone {
    Hips, Spine, Spine1, Chest, Neck, Head, Jaw, EyeL, EyeR,
    /* 9: the left arm */
    ClavicleL, ArmL, ArmTwistL, ForearmL, ForearmTwistL, HandL,
    /* 15: three bones for each finger, from the thumb */
    FingersL,
    /* 30: the right arm */
    ClavicleR = 30, ArmR, ArmTwistR, ForearmR, ForearmTwistR, HandR,
    FingersR,
    /* 51: the legs */
    ThighL = 51, ThighTwistL, CalfL, FootL, ToeL,
    ThighR, ThighTwistR, CalfR, FootR, ToeR,
    /* What swings by itself: the hair behind, the chest, a hem or a chain */
    Back = 61, Front, Hem,
    /* 64: the face, moved from the head */
    LidTopL, LidLowL, LidTopR, LidLowR, BrowInL, BrowOutL, BrowInR, BrowOutR, BrowMid,
    LipTop, LipTopL, LipTopR, SnarlL, SnarlR, CornerL, CornerR, CheekL, CheekR, MasseterL, MasseterR, Nose,
    /* 85: and from the jaw */
    LipLow, LipLowL, LipLowR, Tongue
}

export const BONES = 89;
/* From here on they are the ones of the face */
export const FACE = Bone.LidTopL;
const L = Bone.FingersL, R = Bone.FingersR;

export const BONE_PARENT: readonly number[] = [
    -1, Bone.Hips, Bone.Spine, Bone.Spine1, Bone.Chest, Bone.Neck, Bone.Head, Bone.Head, Bone.Head,
    Bone.Chest, Bone.ClavicleL, Bone.ArmL, Bone.ArmL, Bone.ForearmL, Bone.ForearmL,
    Bone.HandL, L, L + 1, Bone.HandL, L + 3, L + 4, Bone.HandL, L + 6, L + 7, Bone.HandL, L + 9, L + 10, Bone.HandL, L + 12, L + 13,
    Bone.Chest, Bone.ClavicleR, Bone.ArmR, Bone.ArmR, Bone.ForearmR, Bone.ForearmR,
    Bone.HandR, R, R + 1, Bone.HandR, R + 3, R + 4, Bone.HandR, R + 6, R + 7, Bone.HandR, R + 9, R + 10, Bone.HandR, R + 12, R + 13,
    Bone.Hips, Bone.ThighL, Bone.ThighL, Bone.CalfL, Bone.FootL,
    Bone.Hips, Bone.ThighR, Bone.ThighR, Bone.CalfR, Bone.FootR,
    Bone.Head, Bone.Chest, Bone.Hips,
    ...Array(Bone.LipLow - Bone.LidTopL).fill(Bone.Head), Bone.Jaw, Bone.Jaw, Bone.Jaw, Bone.Jaw
];

/* The bone each joint of a clip moves */
export const JOINT_BONE: readonly number[] = [
    Bone.Hips, Bone.Spine, Bone.Spine1, Bone.Chest, Bone.Neck, Bone.Head,
    Bone.ClavicleL, Bone.ArmL, Bone.ForearmL, Bone.HandL, Bone.ClavicleR, Bone.ArmR, Bone.ForearmR, Bone.HandR,
    Bone.ThighL, Bone.CalfL, Bone.FootL, Bone.ToeL, Bone.ThighR, Bone.CalfR, Bone.FootR, Bone.ToeR
];

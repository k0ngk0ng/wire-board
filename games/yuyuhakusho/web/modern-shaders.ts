export const VS_FULLSCREEN = `#version 300 es
precision highp float;
precision highp int;
out vec2 vUV;
void main() {
    vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
    vUV = vec2((pos.x + 1.0) * 0.5, 1.0 - (pos.y + 1.0) * 0.5);
    gl_Position = vec4(pos, 0.0, 1.0);
}
`;

export const VS_FULLSCREEN_FBO = `#version 300 es
precision highp float;
precision highp int;
out vec2 vUV;
void main() {
    vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
    vUV = (pos + 1.0) * 0.5;
    gl_Position = vec4(pos, 0.0, 1.0);
}
`;

export const FS_STAGE_PROC = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUV;
out vec4 FragColor;
uniform sampler2D uLiveBgTex;
uniform int   uShadowEnable;
uniform int   uShadowCount;
uniform vec4  uShadows[4];
uniform float uShadowStr[4];
float yuvDist3(vec3 a, vec3 b) {
    vec3 d = abs(a - b);
    float dy = 0.299 * d.r + 0.587 * d.g + 0.114 * d.b;
    float du = 0.500 * d.b + 0.169 * d.r + 0.331 * d.g;
    float dv = 0.500 * d.r + 0.419 * d.g + 0.081 * d.b;
    return dy * 2.4 + du * 0.42 + dv * 0.48;
}
bool eq3(vec3 a, vec3 b) { return yuvDist3(a, b) < 0.13; }
vec3 deditherBG(vec3 c, vec3 u, vec3 d, vec3 l, vec3 r, vec3 ul, vec3 ur, vec3 dl, vec3 dr, out bool matched) {
    matched = false;
    bool mUL = eq3(c, ul), mUR = eq3(c, ur), mDL = eq3(c, dl), mDR = eq3(c, dr);
    int dCnt = int(mUL) + int(mUR) + int(mDL) + int(mDR);
    bool adjD = (mUL && mUR) || (mUR && mDR) || (mDR && mDL) || (mDL && mUL);
    if (dCnt >= 2 && adjD) {
        vec3 pRef = eq3(u, d) ? u : (eq3(l, r) ? l : (eq3(u, l) ? u : d));
        int pCnt = int(eq3(u, pRef)) + int(eq3(d, pRef)) + int(eq3(l, pRef)) + int(eq3(r, pRef));
        float dcp = yuvDist3(c, pRef);
        if (pCnt >= 3 && dcp >= 0.11 && dcp <= 0.92) {
            matched = true;
            return 0.5 * (c + pRef);
        }
    }
    if (eq3(l, r) && !eq3(c, l)) {
        float dcl = yuvDist3(c, l);
        if (dcl >= 0.11 && dcl <= 0.78) {
            bool vSame = (eq3(c, u) && eq3(l, ul) && eq3(r, ur)) || (eq3(c, d) && eq3(l, dl) && eq3(r, dr));
            if (vSame) {
                matched = true;
                return 0.5 * (c + l);
            }
        }
    }
    return c;
}
vec3 xbrCorner3(vec2 p, vec3 E, vec3 F, vec3 H, vec3 I, vec3 B, vec3 D, vec3 C, vec3 G,
                vec3 F4, vec3 I4, vec3 H5, vec3 I5, inout float bestAmt) {
    if (eq3(E, F) || eq3(E, H)) return E;
    float w_fh = yuvDist3(E, C) + yuvDist3(E, G) + yuvDist3(I, H5) + yuvDist3(I, F4) + 4.0 * yuvDist3(H, F);
    float w_ei = yuvDist3(H, D) + yuvDist3(H, I5) + yuvDist3(F, I4) + yuvDist3(F, B) + 4.0 * yuvDist3(E, I);
    if (w_fh >= w_ei) return E;
    float fg = yuvDist3(F, G);
    float hc = yuvDist3(H, C);
    bool doLeft = (2.0 * fg <= hc) && !eq3(E, G) && !eq3(D, G);
    bool doUp   = (2.0 * hc <= fg) && !eq3(E, C) && !eq3(B, C);
    float sd;
    if (doLeft && !doUp)      sd = (p.x + 2.0 * p.y - 0.5) * 0.4472;
    else if (doUp && !doLeft) sd = (2.0 * p.x + p.y - 0.5) * 0.4472;
    else                      sd = (p.x + p.y - 0.5) * 0.7071;
    float amt = smoothstep(-0.12, 0.12, sd);
    if (amt <= bestAmt) return E;
    bestAmt = amt;
    vec3 px = (yuvDist3(E, F) <= yuvDist3(E, H)) ? F : H;
    return mix(E, px, amt);
}
void main() {
    vec2 sz   = vec2(320.0, 224.0);
    vec2 fp   = vUV * sz;
    vec2 base = floor(fp);
    vec2 sub  = fract(fp);
    vec2 inv  = 1.0 / sz;
    vec2 cUV  = (base + 0.5) * inv;
    vec3 E  = texture(uLiveBgTex, cUV).rgb;
    vec3 B  = texture(uLiveBgTex, cUV + vec2( 0.0, -1.0) * inv).rgb;
    vec3 D  = texture(uLiveBgTex, cUV + vec2(-1.0,  0.0) * inv).rgb;
    vec3 F  = texture(uLiveBgTex, cUV + vec2( 1.0,  0.0) * inv).rgb;
    vec3 H  = texture(uLiveBgTex, cUV + vec2( 0.0,  1.0) * inv).rgb;
    vec3 A  = texture(uLiveBgTex, cUV + vec2(-1.0, -1.0) * inv).rgb;
    vec3 C  = texture(uLiveBgTex, cUV + vec2( 1.0, -1.0) * inv).rgb;
    vec3 G  = texture(uLiveBgTex, cUV + vec2(-1.0,  1.0) * inv).rgb;
    vec3 I  = texture(uLiveBgTex, cUV + vec2( 1.0,  1.0) * inv).rgb;
    vec3 A1 = texture(uLiveBgTex, cUV + vec2(-1.0, -2.0) * inv).rgb;
    vec3 B1 = texture(uLiveBgTex, cUV + vec2( 0.0, -2.0) * inv).rgb;
    vec3 C1 = texture(uLiveBgTex, cUV + vec2( 1.0, -2.0) * inv).rgb;
    vec3 A0 = texture(uLiveBgTex, cUV + vec2(-2.0, -1.0) * inv).rgb;
    vec3 D0 = texture(uLiveBgTex, cUV + vec2(-2.0,  0.0) * inv).rgb;
    vec3 G0 = texture(uLiveBgTex, cUV + vec2(-2.0,  1.0) * inv).rgb;
    vec3 C4 = texture(uLiveBgTex, cUV + vec2( 2.0, -1.0) * inv).rgb;
    vec3 F4 = texture(uLiveBgTex, cUV + vec2( 2.0,  0.0) * inv).rgb;
    vec3 I4 = texture(uLiveBgTex, cUV + vec2( 2.0,  1.0) * inv).rgb;
    vec3 G5 = texture(uLiveBgTex, cUV + vec2(-1.0,  2.0) * inv).rgb;
    vec3 H5 = texture(uLiveBgTex, cUV + vec2( 0.0,  2.0) * inv).rgb;
    vec3 I5 = texture(uLiveBgTex, cUV + vec2( 1.0,  2.0) * inv).rgb;
    bool mE, mB, mD, mF, mH;
    vec3 dE = deditherBG(E, B,  H,  D,  F,  A,  C,  G,  I,  mE);
    vec3 dB = deditherBG(B, B1, E,  A,  C,  A1, C1, D,  F,  mB);
    vec3 dH = deditherBG(H, E,  H5, G,  I,  D,  F,  G5, I5, mH);
    vec3 dD = deditherBG(D, A,  G,  D0, E,  A0, B,  G0, H,  mD);
    vec3 dF = deditherBG(F, C,  I,  E,  F4, B,  C4, H,  I4, mF);
    vec3 dA = A, dC = C, dG = G, dI = I;
    if (mE) {
        if (eq3(A, E) && (mB || mD)) dA = dE;
        if (eq3(C, E) && (mB || mF)) dC = dE;
        if (eq3(G, E) && (mH || mD)) dG = dE;
        if (eq3(I, E) && (mH || mF)) dI = dE;
    }
    E = dE; B = dB; H = dH; D = dD; F = dF; A = dA; C = dC; G = dG; I = dI;
    vec2 p = sub - 0.5;
    float bestAmt = 0.0;
    vec3 col = E;
    vec3 cBR = xbrCorner3(vec2( p.x,  p.y), E, F, H, I, B, D, C, G, F4, I4, H5, I5, bestAmt);
    if (bestAmt > 0.0) col = cBR;
    float prev = bestAmt;
    vec3 cBL = xbrCorner3(vec2(-p.x,  p.y), E, D, H, G, B, F, A, I, D0, G0, H5, G5, bestAmt);
    if (bestAmt > prev) { col = cBL; prev = bestAmt; }
    vec3 cTR = xbrCorner3(vec2( p.x, -p.y), E, F, B, C, H, D, I, A, F4, C4, B1, C1, bestAmt);
    if (bestAmt > prev) { col = cTR; prev = bestAmt; }
    vec3 cTL = xbrCorner3(vec2(-p.x, -p.y), E, D, B, A, H, F, G, C, D0, A0, B1, A1, bestAmt);
    if (bestAmt > prev) col = cTL;
    if (mE && bestAmt < 0.05) {
        vec3 hMix = (p.x >= 0.0) ? mix(E, F, p.x * 0.55) : mix(E, D, -p.x * 0.55);
        vec3 vMix = (p.y >= 0.0) ? mix(hMix, H, p.y * 0.45) : mix(hMix, B, -p.y * 0.45);
        col = vMix;
    }
    vec3 avg4 = 0.25 * (B + H + D + F);
    col = clamp(col + clamp((col - avg4) * 0.16, -0.035, 0.035), 0.0, 1.0);
    vec2 vc = vUV * 2.0 - 1.0;
    float vig = 1.0 - 0.08 * dot(vc * vec2(0.75, 0.55), vc * vec2(0.75, 0.55));
    col *= vig;
    if (uShadowEnable != 0) {
        vec2 sp = vUV * vec2(1280.0, 896.0);
        for (int i = 0; i < 4; ++i) {
            if (i >= uShadowCount) break;
            vec4 s = uShadows[i];
            vec2 d = (sp - s.xy) / max(s.zw, vec2(1.0));
            float d2 = dot(d, d);
            if (d2 < 2.2) {
                float fall = exp(-2.15 * d2) * clamp(1.30 - 0.62 * d2, 0.0, 1.0);
                float al = clamp(fall * uShadowStr[i], 0.0, 0.82);
                col *= (1.0 - al * vec3(0.92, 0.96, 0.82));
            }
        }
    }
    FragColor = vec4(col, 1.0);
}
`;

export const FS_SPRITE_XBRZ = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUV;
out vec4 FragColor;
uniform sampler2D uSpriteTex;
uniform int uCrispMode;
float yuvDist(vec4 a, vec4 b) {
    if (a.a < 0.5 && b.a < 0.5) return 0.0;
    if (a.a < 0.5 || b.a < 0.5) return 3.2;
    vec3 d = abs(a.rgb - b.rgb);
    float dy = 0.299 * d.r + 0.587 * d.g + 0.114 * d.b;
    float du = 0.500 * d.b + 0.169 * d.r + 0.331 * d.g;
    float dv = 0.500 * d.r + 0.419 * d.g + 0.081 * d.b;
    return dy * 2.4 + du * 0.42 + dv * 0.48;
}
bool eqCol(vec4 a, vec4 b) {
    return yuvDist(a, b) < 0.14;
}
float luma3(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec4 dedither2D(vec4 c, vec4 u, vec4 d, vec4 l, vec4 r, vec4 ul, vec4 ur, vec4 dl, vec4 dr, out bool matched) {
    matched = false;
    if (c.a < 0.5 || u.a < 0.5 || d.a < 0.5 || l.a < 0.5 || r.a < 0.5) return c;
    if (luma3(c.rgb) < 0.14) return c;
    bool mUL = eqCol(c, ul); bool mUR = eqCol(c, ur);
    bool mDL = eqCol(c, dl); bool mDR = eqCol(c, dr);
    int dCnt = int(mUL) + int(mUR) + int(mDL) + int(mDR);
    bool adjDiag = (mUL && mUR) || (mUR && mDR) || (mDR && mDL) || (mDL && mUL);
    if (dCnt < 2 || !adjDiag) return c;
    vec4 pRef = eqCol(u, d) ? u : (eqCol(l, r) ? l : (eqCol(u, l) ? u : d));
    if (luma3(pRef.rgb) < 0.14) return c;
    int pCnt = int(eqCol(u, pRef)) + int(eqCol(d, pRef)) + int(eqCol(l, pRef)) + int(eqCol(r, pRef));
    if (pCnt < 3) return c;
    float distCP = yuvDist(c, pRef);
    if (distCP < 0.14 || distCP > 1.05) return c;
    matched = true;
    return vec4(0.5 * (c.rgb + pRef.rgb), 1.0);
}
vec4 alphaSafeMix(vec4 baseC, vec4 blendC, float t) {
    if (t <= 0.001) return baseC;
    if (t >= 0.999) return blendC;
    if (baseC.a < 0.5 && blendC.a >= 0.5) return vec4(blendC.rgb, t);
    if (baseC.a >= 0.5 && blendC.a < 0.5) return vec4(baseC.rgb, 1.0 - t);
    if (baseC.a < 0.5 && blendC.a < 0.5) return vec4(0.0);
    return mix(baseC, blendC, t);
}
vec4 xbrCorner(vec2 p, vec4 E, vec4 F, vec4 H, vec4 I, vec4 B, vec4 D, vec4 C, vec4 G,
               vec4 F4, vec4 I4, vec4 H5, vec4 I5, inout float bestAmt) {
    if (eqCol(E, F) || eqCol(E, H)) return E;
    float w_fh = yuvDist(E, C) + yuvDist(E, G) + yuvDist(I, H5) + yuvDist(I, F4) + 4.0 * yuvDist(H, F);
    float w_ei = yuvDist(H, D) + yuvDist(H, I5) + yuvDist(F, I4) + yuvDist(F, B) + 4.0 * yuvDist(E, I);
    if (w_fh >= w_ei) return E;
    float fg = yuvDist(F, G);
    float hc = yuvDist(H, C);
    bool doLeft = (2.0 * fg <= hc) && !eqCol(E, G) && !eqCol(D, G);
    bool doUp   = (2.0 * hc <= fg) && !eqCol(E, C) && !eqCol(B, C);
    float sd;
    if (doLeft && !doUp) {
        sd = (p.x + 2.0 * p.y - 0.5) * 0.4472;
    } else if (doUp && !doLeft) {
        sd = (2.0 * p.x + p.y - 0.5) * 0.4472;
    } else {
        sd = (p.x + p.y - 0.5) * 0.7071;
    }
    float amt = smoothstep(-0.10, 0.10, sd);
    if (amt <= bestAmt) return E;
    bestAmt = amt;
    vec4 px = (yuvDist(E, F) <= yuvDist(E, H)) ? F : H;
    return alphaSafeMix(E, px, amt);
}
void main() {
    vec2 sz  = vec2(320.0, 224.0);
    vec2 fp  = vUV * sz;
    vec2 base = floor(fp);
    vec2 sub  = fract(fp);
    vec2 inv  = 1.0 / sz;
    vec2 cUV  = (base + 0.5) * inv;
    vec4 E = texture(uSpriteTex, cUV);
    if (uCrispMode != 0) {
        FragColor = (E.a < 0.5) ? vec4(0.0) : vec4(E.rgb, 1.0);
        return;
    }
    vec4 B = texture(uSpriteTex, cUV + vec2( 0.0, -1.0) * inv);
    vec4 D = texture(uSpriteTex, cUV + vec2(-1.0,  0.0) * inv);
    vec4 F = texture(uSpriteTex, cUV + vec2( 1.0,  0.0) * inv);
    vec4 H = texture(uSpriteTex, cUV + vec2( 0.0,  1.0) * inv);
    if (E.a < 0.5 && B.a < 0.5 && D.a < 0.5 && F.a < 0.5 && H.a < 0.5) {
        FragColor = vec4(0.0);
        return;
    }
    vec4 A  = texture(uSpriteTex, cUV + vec2(-1.0, -1.0) * inv);
    vec4 C  = texture(uSpriteTex, cUV + vec2( 1.0, -1.0) * inv);
    vec4 G  = texture(uSpriteTex, cUV + vec2(-1.0,  1.0) * inv);
    vec4 I  = texture(uSpriteTex, cUV + vec2( 1.0,  1.0) * inv);
    vec4 A1 = texture(uSpriteTex, cUV + vec2(-1.0, -2.0) * inv);
    vec4 B1 = texture(uSpriteTex, cUV + vec2( 0.0, -2.0) * inv);
    vec4 C1 = texture(uSpriteTex, cUV + vec2( 1.0, -2.0) * inv);
    vec4 A0 = texture(uSpriteTex, cUV + vec2(-2.0, -1.0) * inv);
    vec4 D0 = texture(uSpriteTex, cUV + vec2(-2.0,  0.0) * inv);
    vec4 G0 = texture(uSpriteTex, cUV + vec2(-2.0,  1.0) * inv);
    vec4 C4 = texture(uSpriteTex, cUV + vec2( 2.0, -1.0) * inv);
    vec4 F4 = texture(uSpriteTex, cUV + vec2( 2.0,  0.0) * inv);
    vec4 I4 = texture(uSpriteTex, cUV + vec2( 2.0,  1.0) * inv);
    vec4 G5 = texture(uSpriteTex, cUV + vec2(-1.0,  2.0) * inv);
    vec4 H5 = texture(uSpriteTex, cUV + vec2( 0.0,  2.0) * inv);
    vec4 I5 = texture(uSpriteTex, cUV + vec2( 1.0,  2.0) * inv);
    bool mE, mB, mD, mF, mH;
    vec4 dE = dedither2D(E, B,  H,  D,  F,  A,  C,  G,  I,  mE);
    vec4 dB = dedither2D(B, B1, E,  A,  C,  A1, C1, D,  F,  mB);
    vec4 dH = dedither2D(H, E,  H5, G,  I,  D,  F,  G5, I5, mH);
    vec4 dD = dedither2D(D, A,  G,  D0, E,  A0, B,  G0, H,  mD);
    vec4 dF = dedither2D(F, C,  I,  E,  F4, B,  C4, H,  I4, mF);
    vec4 dA = A, dC = C, dG = G, dI = I;
    if (mE) {
        if (eqCol(A, E) && (mB || mD)) dA = dE;
        if (eqCol(C, E) && (mB || mF)) dC = dE;
        if (eqCol(G, E) && (mH || mD)) dG = dE;
        if (eqCol(I, E) && (mH || mF)) dI = dE;
    }
    E = dE; B = dB; H = dH; D = dD; F = dF; A = dA; C = dC; G = dG; I = dI;
    vec2 p = sub - 0.5;
    float bestAmt = 0.0;
    vec4 outC = (E.a < 0.5) ? vec4(0.0) : vec4(E.rgb, 1.0);
    vec4 cBR = xbrCorner(vec2( p.x,  p.y), E, F, H, I, B, D, C, G, F4, I4, H5, I5, bestAmt);
    if (bestAmt > 0.0) outC = cBR;
    float prev = bestAmt;
    vec4 cBL = xbrCorner(vec2(-p.x,  p.y), E, D, H, G, B, F, A, I, D0, G0, H5, G5, bestAmt);
    if (bestAmt > prev) { outC = cBL; prev = bestAmt; }
    vec4 cTR = xbrCorner(vec2( p.x, -p.y), E, F, B, C, H, D, I, A, F4, C4, B1, C1, bestAmt);
    if (bestAmt > prev) { outC = cTR; prev = bestAmt; }
    vec4 cTL = xbrCorner(vec2(-p.x, -p.y), E, D, B, A, H, F, G, C, D0, A0, B1, A1, bestAmt);
    if (bestAmt > prev) outC = cTL;
    FragColor = outC;
}
`;

export const FS_SPRITE_CEL = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUV;
out vec4 FragColor;
uniform sampler2D uSpriteHD;
uniform vec3 uStageGain;
uniform int  uCrispMode;
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
bool isDarkPx(vec4 s) { return s.a > 0.55 && luma(s.rgb) < 0.19; }
void main() {
    vec4 C = texture(uSpriteHD, vUV);
    if (C.a < 0.02) discard;
    if (uCrispMode != 0) {
        FragColor = C;
        return;
    }
    vec2 inv = 1.0 / vec2(textureSize(uSpriteHD, 0));
    vec4 U  = texture(uSpriteHD, vUV + vec2( 0.0,  1.0) * inv);
    vec4 D  = texture(uSpriteHD, vUV + vec2( 0.0, -1.0) * inv);
    vec4 L  = texture(uSpriteHD, vUV + vec2(-1.0,  0.0) * inv);
    vec4 R  = texture(uSpriteHD, vUV + vec2( 1.0,  0.0) * inv);
    vec4 UL = texture(uSpriteHD, vUV + vec2(-1.0,  1.0) * inv);
    vec4 UR = texture(uSpriteHD, vUV + vec2( 1.0,  1.0) * inv);
    vec4 DL = texture(uSpriteHD, vUV + vec2(-1.0, -1.0) * inv);
    vec4 DR = texture(uSpriteHD, vUV + vec2( 1.0, -1.0) * inv);
    vec3 col = C.rgb;
    float lc = luma(col);
    if (lc < 0.18 && C.a > 0.85) {
        bool dU = isDarkPx(U), dD = isDarkPx(D), dL = isDarkPx(L), dR = isDarkPx(R);
        int dark1 = int(dU) + int(dD) + int(dL) + int(dR);
        int darkDiag = int(isDarkPx(UL)) + int(isDarkPx(UR)) + int(isDarkPx(DL)) + int(isDarkPx(DR));
        bool canThin = false;
        if (dark1 == 3) {
            if (!dL || !dR) {
                canThin = isDarkPx(texture(uSpriteHD, vUV + vec2(0.0,  3.0) * inv))
                       || isDarkPx(texture(uSpriteHD, vUV + vec2(0.0, -3.0) * inv));
            } else {
                canThin = isDarkPx(texture(uSpriteHD, vUV + vec2( 3.0, 0.0) * inv))
                       || isDarkPx(texture(uSpriteHD, vUV + vec2(-3.0, 0.0) * inv));
            }
        } else if (dark1 == 2 && darkDiag >= 3) {
            canThin = true;
        }
        if (canThin) {
            vec3 bestCol = col;
            float bestL = lc;
            vec4 nbs[8] = vec4[8](U, D, L, R, UL, UR, DL, DR);
            for (int i = 0; i < 8; ++i) {
                if (nbs[i].a > 0.78) {
                    float nl = luma(nbs[i].rgb);
                    if (nl > bestL) { bestL = nl; bestCol = nbs[i].rgb; }
                }
            }
            if (bestL > lc + 0.18) {
                col = mix(col, bestCol, 0.58);
                lc = luma(col);
            }
        }
    }
    vec3 nbSum = vec3(0.0);
    float nbW = 0.0;
    if (U.a > 0.75) { nbSum += U.rgb; nbW += 1.0; }
    if (D.a > 0.75) { nbSum += D.rgb; nbW += 1.0; }
    if (L.a > 0.75) { nbSum += L.rgb; nbW += 1.0; }
    if (R.a > 0.75) { nbSum += R.rgb; nbW += 1.0; }
    if (nbW >= 3.0 && C.a > 0.85) {
        vec3 avg = nbSum / nbW;
        col = clamp(col + clamp((col - avg) * 0.22, -0.045, 0.045), 0.0, 1.0);
    }
    float aR = texture(uSpriteHD, vUV + vec2( 1.5,  0.0) * inv).a;
    float aL = texture(uSpriteHD, vUV + vec2(-1.5,  0.0) * inv).a;
    float aU = texture(uSpriteHD, vUV + vec2( 0.0,  1.5) * inv).a;
    float aD = texture(uSpriteHD, vUV + vec2( 0.0, -1.5) * inv).a;
    vec2 gA = vec2(aR - aL, aU - aD);
    float gLen = length(gA);
    if (gLen > 0.08) {
        vec2 nrm = -gA / gLen;
        float rim = dot(nrm, normalize(vec2(-0.62, 0.78)));
        float rimMask = smoothstep(0.10, 0.55, gLen) * smoothstep(0.55, 0.95, C.a);
        if (rim > 0.25) {
            col = clamp(col * (1.0 + 0.11 * (rim - 0.25) * rimMask) + vec3(0.025, 0.022, 0.018) * (rim - 0.25) * rimMask, 0.0, 1.0);
        } else if (rim < -0.25) {
            col *= (1.0 - 0.10 * (-rim - 0.25) * rimMask);
        }
        float inkMask = smoothstep(0.22, 0.85, gLen) * smoothstep(0.18, 0.85, C.a) * smoothstep(0.10, 0.30, lc);
        col = mix(col, col * 0.34, inkMask * 0.42);
    }
    vec3 amb = clamp(uStageGain, 0.72, 1.12);
    col *= mix(vec3(1.0), amb, 0.20 * (1.0 - lc));
    FragColor = vec4(clamp(col, 0.0, 1.0), C.a);
}
`;

export const FS_BLOOM_EXTRACT = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUV;
out vec4 FragColor;
uniform sampler2D uSpriteTex;
bool isVividEnergy(vec4 s) {
    if (s.a < 0.5) return false;
    float mx = max(s.r, max(s.g, s.b));
    float mn = min(s.r, min(s.g, s.b));
    float sat = mx - mn;
    if (mx < 0.84 || sat < 0.52) return false;
    bool fire  = (s.r >= 0.86 && s.b <= 0.24 && s.g <= 0.74);
    bool green = (s.g >= 0.74 && s.r <= 0.49);
    bool cyan  = (s.b >= 0.84 && s.g >= 0.47 && s.r <= 0.47);
    return fire || green || cyan;
}
void main() {
    if (vUV.y < 0.20) { FragColor = vec4(0.0); return; }
    vec4 s = texture(uSpriteTex, vUV);
    if (isVividEnergy(s)) { FragColor = vec4(s.rgb, 1.0); return; }
    float mn = min(s.r, min(s.g, s.b));
    if (s.a > 0.5 && mn >= 0.88) {
        vec2 inv = vec2(1.0 / 320.0, 1.0 / 224.0);
        for (int dy = -2; dy <= 2; ++dy) {
            for (int dx = -2; dx <= 2; ++dx) {
                if (isVividEnergy(texture(uSpriteTex, vUV + vec2(dx, dy) * inv * 1.5))) {
                    FragColor = vec4(s.rgb, 1.0);
                    return;
                }
            }
        }
    }
    FragColor = vec4(0.0);
}
`;

export const FS_BLOOM_BLUR = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUV;
out vec4 FragColor;
uniform sampler2D uTex;
uniform vec2 uDir;
void main() {
    const float w[5] = float[](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
    vec3 acc = texture(uTex, vUV).rgb * w[0];
    for (int i = 1; i < 5; ++i) {
        acc += texture(uTex, vUV + uDir * float(i)).rgb * w[i];
        acc += texture(uTex, vUV - uDir * float(i)).rgb * w[i];
    }
    FragColor = vec4(acc, 1.0);
}
`;

export const FS_BLIT = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUV;
out vec4 FragColor;
uniform sampler2D uTex;
uniform float uScale;
void main() {
    FragColor = vec4(texture(uTex, vUV).rgb * uScale, 1.0);
}
`;

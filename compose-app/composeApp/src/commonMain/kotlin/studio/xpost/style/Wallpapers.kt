package studio.xpost.style

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.asComposeShader
import androidx.compose.ui.graphics.drawscope.DrawScope
import org.jetbrains.skia.RuntimeEffect
import org.jetbrains.skia.RuntimeShaderBuilder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

enum class Mood { Light, Vivid, Dark }

/**
 * A procedurally generated backdrop. Everything is computed per pixel by an SkSL shader from
 * (seed, palette, variant) in dp-relative coordinates, so the preview (GPU) and the export (CPU
 * raster, any scale) show the same picture and nothing has to be downloaded.
 */
class Wallpaper internal constructor(
    val id: String,
    val name: String,
    val category: String,
    internal val program: Program,
    internal val variant: Float,
    val moods: Set<Mood>,
    /** "calm" or "vivid" (warm/cool come from the palette). */
    val energy: String,
    val defaultGrain: Float = 0.12f,
    val defaultVignette: Float = 0f,
)

internal enum class Program { Mesh, Aurora, Blobs, Waves, Grain, Geometric, Paper, Night, Plain }

object Wallpapers {
    val all: List<Wallpaper> = listOf(
        Wallpaper("mesh-soft", "Soft mesh", "Mesh", Program.Mesh, 0f, setOf(Mood.Light, Mood.Vivid), "calm"),
        Wallpaper("mesh-bold", "Bold mesh", "Mesh", Program.Mesh, 1f, setOf(Mood.Vivid, Mood.Dark), "vivid"),
        Wallpaper("aurora-night", "Northern lights", "Aurora", Program.Aurora, 1f, setOf(Mood.Dark), "vivid", defaultVignette = 0.3f),
        Wallpaper("aurora-veil", "Veil", "Aurora", Program.Aurora, 0f, setOf(Mood.Dark, Mood.Vivid), "calm", defaultVignette = 0.2f),
        Wallpaper("blobs-soft", "Soft shapes", "Blobs", Program.Blobs, 0f, setOf(Mood.Light, Mood.Vivid), "calm"),
        Wallpaper("blobs-pebble", "Pebbles", "Blobs", Program.Blobs, 1f, setOf(Mood.Light, Mood.Vivid, Mood.Dark), "vivid", defaultGrain = 0.18f),
        Wallpaper("waves-dune", "Dunes", "Waves", Program.Waves, 0f, setOf(Mood.Light, Mood.Vivid), "calm", defaultGrain = 0.16f),
        Wallpaper("waves-tide", "Tide", "Waves", Program.Waves, 1f, setOf(Mood.Vivid, Mood.Dark), "vivid"),
        Wallpaper("grain-fade", "Fade", "Grain", Program.Grain, 0f, setOf(Mood.Light, Mood.Vivid), "calm", defaultGrain = 0.5f),
        Wallpaper("grain-dusk", "Dusk", "Grain", Program.Grain, 1f, setOf(Mood.Dark, Mood.Vivid), "calm", defaultGrain = 0.45f, defaultVignette = 0.25f),
        Wallpaper("geo-tiles", "Tiles", "Geometric", Program.Geometric, 0f, setOf(Mood.Light, Mood.Vivid), "vivid"),
        Wallpaper("geo-dots", "Dots", "Geometric", Program.Geometric, 1f, setOf(Mood.Light, Mood.Dark), "calm"),
        Wallpaper("paper-cream", "Paper", "Paper", Program.Paper, 0f, setOf(Mood.Light), "calm", defaultGrain = 0.22f),
        Wallpaper("paper-wash", "Watercolor", "Paper", Program.Paper, 1f, setOf(Mood.Light), "calm", defaultGrain = 0.2f),
        Wallpaper("night-stars", "Starlight", "Night", Program.Night, 0f, setOf(Mood.Dark), "calm", defaultVignette = 0.2f),
        Wallpaper("night-glow", "Glow", "Night", Program.Night, 1f, setOf(Mood.Dark), "vivid", defaultVignette = 0.25f),
    )
    private val byId = all.associateBy { it.id }
    fun get(id: String): Wallpaper = byId[id] ?: all[0]
    val categories: List<String> = all.map { it.category }.distinct()
}

// ------------------------------------------------------------------------------------------ SkSL

private const val PRELUDE = """
uniform float2 iSize;
uniform float iUnit;
uniform float iSeed;
uniform float iVariant;
uniform float iGrain;
uniform float iVignette;
uniform float4 c0;
uniform float4 c1;
uniform float4 c2;
uniform float4 c3;
uniform float4 c4;

float h21(float2 p) {
    float3 p3 = fract(float3(p.x, p.y, p.x) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
float h11(float x) { return h21(float2(x * 1.37 + 0.5, iSeed * 0.731 + 3.0)); }
float vnoise(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + float2(1.0, 0.0)), u.x), mix(h21(i + float2(0.0, 1.0)), h21(i + float2(1.0, 1.0)), u.x), u.y);
}
float fbm(float2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * vnoise(p); p = p * 2.03 + float2(17.1, 9.2); a *= 0.5; }
    return v;
}
float3 L(float4 c) { return c.rgb * c.rgb; }
float3 palf(float i) {
    if (i < 0.5) return L(c0);
    if (i < 1.5) return L(c1);
    if (i < 2.5) return L(c2);
    if (i < 3.5) return L(c3);
    return L(c4);
}
float wrap5(float i) { return i - 5.0 * floor(i / 5.0); }
half4 finish(float3 lin, float2 p) {
    float3 c = sqrt(max(lin, float3(0.0)));
    float tx = min(p.x, iSize.x - p.x) / iSize.x;
    float ty = min(p.y, iSize.y - p.y) / iSize.x;
    float e = 2.0 * tx * ty / (tx + ty + 0.0001);
    c *= 1.0 - iVignette * 0.5 * pow(1.0 - smoothstep(0.0, 0.45, e), 1.6);
    float2 g = floor(p / max(iUnit * 0.85, 1.0));
    float n = h21(g + float2(iSeed * 0.13, 7.0)) + h21(g * 1.7 + 3.1) - 1.0;
    c += n * iGrain * 0.075 * (0.55 + 0.45 * (1.0 - dot(c, float3(0.299, 0.587, 0.114))));
    return half4(half3(clamp(c, 0.0, 1.0)), 1.0);
}
"""

private val SOURCES = mapOf(
    Program.Mesh to """
half4 main(float2 p) {
    float asp = iSize.y / iSize.x;
    float2 q = p / iSize.x;
    float2 w = float2(fbm(q * 2.1 + iSeed * 0.37), fbm(q * 2.1 + float2(31.7, iSeed * 0.11))) - 0.5;
    q += w * (0.22 + 0.14 * iVariant);
    float3 acc = float3(0.0);
    float ws = 0.0;
    float span = max(asp, 1.0);
    for (int i = 0; i < 10; i++) {
        float fi = float(i);
        float2 c = float2(h11(fi * 3.1 + 1.0) * 1.3 - 0.15, (h11(fi * 7.3 + 2.0) * 1.2 - 0.1) * span);
        float d = length(q - c);
        float wt = 1.0 / pow(d * d + 0.015, 1.5 + 0.4 * iVariant);
        float idx = wrap5(fi);
        if (iVariant < 0.5 && idx > 3.5) idx = 0.0;
        acc += palf(idx) * wt;
        ws += wt;
    }
    return finish(acc / ws, p);
}
""",
    Program.Aurora to """
half4 main(float2 p) {
    float asp = iSize.y / iSize.x;
    float2 q = p / iSize.x;
    float3 col = mix(palf(0.0), palf(1.0), smoothstep(0.0, max(asp, 1.0) * 1.1, q.y));
    float period = 1.25;
    float band = floor(q.y / period);
    float yy = q.y - band * period;
    for (int k = 0; k < 3; k++) {
        float fk = float(k);
        float x = q.x * (1.6 + fk * 0.6) + iSeed * 0.13 + fk * 1.7 + band * 3.1;
        float curve = 0.34 + fk * 0.12 + 0.07 * sin(x * 2.3) + 0.045 * sin(x * 5.1 + 1.3) + 0.12 * (fbm(float2(x * 0.7, fk * 3.0 + band)) - 0.5);
        float dy = yy - curve;
        float rays = 0.55 + 0.45 * fbm(float2(q.x * 14.0 + fk * 5.0 + iSeed, yy * 1.2));
        float up = exp(dy * (3.2 - 1.2 * iVariant)) * step(dy, 0.0);
        float edge = exp(-abs(dy) * 38.0);
        float inten = (up * rays * 0.55 + edge * 0.45) * (0.55 + 0.45 * iVariant);
        col += palf(2.0 + fk) * inten * 0.95;
    }
    return finish(col, p);
}
""",
    Program.Blobs to """
half4 main(float2 p) {
    float asp = iSize.y / iSize.x;
    float2 q = p / iSize.x;
    float3 col = palf(0.0);
    float span = max(asp, 1.0);
    for (int i = 0; i < 14; i++) {
        float fi = float(i);
        float2 c = float2(h11(fi * 1.7 + 3.0) * 1.3 - 0.15, h11(fi * 2.9 + 5.0) * (span + 0.3) - 0.15);
        float r = 0.14 + 0.24 * h11(fi * 4.1 + 7.0);
        float2 dq = q - c;
        float ang = h11(fi * 5.3 + 1.0) * 6.283;
        float2 rq = float2(dq.x * cos(ang) - dq.y * sin(ang), dq.x * sin(ang) + dq.y * cos(ang));
        float d = length(rq * float2(1.0, 1.0 + 0.35 * h11(fi * 6.1)));
        d += 0.025 * (vnoise(rq * 6.0 + fi) - 0.5);
        float soft = iVariant < 0.5 ? r * 0.75 : 1.2 / iSize.x;
        float a = 1.0 - smoothstep(r - soft, r, d);
        float3 bc = palf(1.0 + (fi - 4.0 * floor(fi / 4.0)));
        col = mix(col, bc, a * (iVariant < 0.5 ? 0.7 : 0.92));
    }
    return finish(col, p);
}
""",
    Program.Waves to """
float3 ramp(float i) {
    float t = i - 8.0 * floor(i / 8.0);
    float k = t < 4.5 ? t : 8.0 - t;
    return palf(clamp(k, 0.0, 4.0));
}
half4 main(float2 p) {
    float2 q = p / iSize.x;
    float aa = 1.4 / iSize.x;
    float bandH = iVariant < 0.5 ? 0.19 : 0.15;
    float amp = iVariant < 0.5 ? 0.045 : 0.07;
    float3 col = ramp(0.0);
    float first = max(0.0, floor(q.y / bandH) - 3.0);
    for (int j = 0; j < 7; j++) {
        float i = first + float(j);
        float ph = h11(i * 2.3 + 1.0) * 6.283;
        float base = (i + 0.6) * bandH;
        float y = base + amp * sin(q.x * (2.6 + 1.4 * h11(i)) + ph) + amp * 0.45 * sin(q.x * (6.3 + 2.0 * h11(i + 9.0)) + ph * 1.7);
        float s = smoothstep(y - aa, y + aa, q.y);
        float3 bc = ramp(i + 1.0);
        float shade = 1.0 - 0.16 * exp(-max(q.y - y, 0.0) * 26.0) * s;
        col = mix(col, bc * shade, s);
    }
    return finish(col, p);
}
""",
    Program.Grain to """
half4 main(float2 p) {
    float asp = iSize.y / iSize.x;
    float2 q = p / iSize.x;
    float ang = h11(2.0) * 1.2 + 0.25;
    float t = clamp((q.x * cos(ang) + (q.y / max(asp, 1.0)) * sin(ang) * 1.2) / 1.35 + 0.08 * (fbm(q * 1.5 + iSeed) - 0.5), 0.0, 1.0);
    float3 col = t < 0.5 ? mix(palf(0.0), palf(1.0), t * 2.0) : mix(palf(1.0), palf(2.0), t * 2.0 - 1.0);
    float2 gc = float2(h11(5.0), h11(6.0) * max(asp, 1.0));
    col = mix(col, palf(3.0), 0.55 * exp(-length(q - gc) * 2.6));
    return finish(col, p);
}
""",
    Program.Geometric to """
half4 main(float2 p) {
    float2 q = p / iSize.x;
    float tile = iVariant < 0.5 ? 0.2 : 0.075;
    float2 g = q / tile;
    float2 id = floor(g);
    float2 f = fract(g);
    float aa = 1.6 / (iSize.x * tile);
    float r = h21(id + iSeed * 0.37);
    float r2 = h21(id * 1.31 + 19.7 + iSeed);
    float3 base = palf(0.0);
    if (iVariant > 0.5) {
        // Soft, slightly irregular dots (jittered so the grid never reads as a hard pattern).
        float2 jit = (float2(h21(id + 5.1), h21(id + 9.7)) - 0.5) * 0.3;
        float d = length(f - 0.5 - jit);
        float rad = 0.08 + 0.12 * vnoise(id * 0.35 + iSeed);
        float a = 1.0 - smoothstep(rad - aa * 2.0, rad + aa * 2.0, d);
        float3 tint = mix(base, palf(1.0 + floor(r * 3.0)), 0.45);
        float3 wash = mix(base, palf(2.0), 0.25 * fbm(q * 2.0 + iSeed));
        return finish(mix(wash, tint, a), p);
    }
    float3 bg = mix(base, palf(1.0 + floor(r * 4.0)), 0.35);
    float3 fg = mix(base, palf(1.0 + floor(wrap5(r * 13.0) * 0.8)), 0.8);
    float m = 0.0;
    if (r2 < 0.28) {
        float2 corner = float2(step(0.5, h21(id + 3.3)), step(0.5, h21(id + 4.4)));
        m = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, length(f - corner));
    } else if (r2 < 0.52) {
        m = 1.0 - smoothstep(0.36 - aa, 0.36 + aa, length(f - 0.5));
    } else if (r2 < 0.74) {
        float s = h21(id + 8.8) < 0.5 ? f.x + f.y : f.x + 1.0 - f.y;
        m = smoothstep(1.0 - aa, 1.0 + aa, s);
    } else {
        float2 c = float2(0.5, step(0.5, h21(id + 2.2)));
        m = (1.0 - smoothstep(0.5 - aa, 0.5 + aa, length(f - c)));
    }
    return finish(mix(bg, fg, m), p);
}
""",
    Program.Paper to """
half4 main(float2 p) {
    float asp = iSize.y / iSize.x;
    float2 q = p / iSize.x;
    float2 d = p / iUnit;
    float3 col = palf(0.0);
    col *= 0.975 + 0.035 * fbm(q * 5.0 + iSeed);
    float fib = vnoise(float2(d.x * 0.09, d.y * 0.9) + iSeed) * vnoise(float2(d.x * 0.6, d.y * 0.05) + 3.0);
    col *= 1.0 - 0.06 * smoothstep(0.45, 0.85, fib);
    float span = max(asp, 1.0);
    float washes = iVariant < 0.5 ? 1.0 : 3.0;
    for (int i = 0; i < 4; i++) {
        float fi = float(i);
        if (fi < washes) {
            float2 c = float2(h11(fi * 2.0 + 11.0) * 1.2 - 0.1, h11(fi * 3.0 + 13.0) * span);
            float rr = 0.35 + 0.3 * h11(fi + 17.0);
            float dd = length(q - c) + 0.12 * (fbm(q * 3.0 + fi * 7.0) - 0.5);
            float a = (1.0 - smoothstep(rr * 0.4, rr, dd)) * (iVariant < 0.5 ? 0.45 : 0.6);
            float edge = exp(-abs(dd - rr * 0.82) * 60.0) * 0.12 * iVariant;
            col = mix(col, palf(1.0 + wrap5(fi) - 4.0 * floor(fi / 4.0)), a);
            col *= 1.0 - edge;
        }
    }
    return finish(col, p);
}
""",
    Program.Night to """
half4 main(float2 p) {
    float asp = iSize.y / iSize.x;
    float2 q = p / iSize.x;
    float span = max(asp, 1.0);
    float3 col = mix(palf(0.0), palf(1.0), smoothstep(-0.2, span * 1.2, q.y));
    float2 gc = float2(0.2 + 0.6 * h11(1.0), span * (0.75 + 0.2 * h11(2.0)));
    float glow = exp(-length((q - gc) * float2(1.0, 1.5)) * (iVariant < 0.5 ? 3.2 : 2.0));
    col += palf(2.0) * glow * (iVariant < 0.5 ? 0.35 : 0.7);
    if (iVariant > 0.5) {
        float2 gc2 = float2(1.0 - gc.x, span * 0.15);
        col += palf(3.0) * exp(-length(q - gc2) * 3.0) * 0.4;
    }
    float2 d = p / iUnit;
    float cellSize = 9.0;
    float2 cell = floor(d / cellSize);
    float2 fc = fract(d / cellSize);
    float s = h21(cell + float2(iSeed * 0.71, 1.3));
    float th = 0.955;
    if (s > th) {
        float2 sp = float2(h21(cell + 3.1), h21(cell + 5.7)) * 0.7 + 0.15;
        float dist = length(fc - sp) * cellSize;
        float size = 0.45 + 0.9 * h21(cell + 9.3);
        float b = (s - th) / (1.0 - th);
        col += float3(0.95, 0.93, 0.88) * (1.0 - smoothstep(0.0, size, dist)) * (0.35 + 0.65 * b) * (1.0 - glow * 0.6);
    }
    return finish(col, p);
}
""",
    Program.Plain to """
half4 main(float2 p) {
    float3 col = palf(0.0);
    if (iVariant > 0.5) {
        float a = iSeed * 0.0174533;
        float2 dir = float2(cos(a), sin(a));
        float2 c = p - iSize * 0.5;
        float ext = abs(dir.x) * iSize.x * 0.5 + abs(dir.y) * iSize.y * 0.5;
        float t = clamp(dot(c, dir) / max(ext, 1.0) * 0.5 + 0.5, 0.0, 1.0);
        if (iVariant < 1.5) col = mix(palf(0.0), palf(1.0), t);
        else col = t < 0.5 ? mix(palf(0.0), palf(1.0), t * 2.0) : mix(palf(1.0), palf(2.0), t * 2.0 - 1.0);
    }
    return finish(col, p);
}
""",
)

private val effects = mutableMapOf<Program, RuntimeEffect?>()

private fun effect(p: Program): RuntimeEffect? = effects.getOrPut(p) {
    try {
        RuntimeEffect.makeForShader(PRELUDE + SOURCES.getValue(p))
    } catch (e: Throwable) {
        println("XPS: SkSL compile failed for $p: ${e.message}")
        null
    }
}

/** Checks that every program compiles (used by tests / diagnostics). */
fun wallpaperCompileErrors(): List<String> = Program.entries.mapNotNull { p -> if (effect(p) == null) p.name else null }

/** Everything needed to run a backdrop program: the SkSL source and its uniforms (size is added per draw). */
class ShaderSpec(
    val key: String,
    val source: String,
    val unit: Float,
    val seed: Float,
    val variant: Float,
    val grain: Float,
    val vignette: Float,
    val colors: List<Color>,
    val fallback: List<Color>,
) {
    internal val program: Program get() = Program.valueOf(key)

    /** Uniforms as name -> values, in the order the GPU renderer sets them. */
    fun uniforms(width: Float, height: Float): List<Pair<String, FloatArray>> = buildList {
        add("iSize" to floatArrayOf(width, height))
        add("iUnit" to floatArrayOf(unit))
        add("iSeed" to floatArrayOf(seed))
        add("iVariant" to floatArrayOf(variant))
        add("iGrain" to floatArrayOf(grain))
        add("iVignette" to floatArrayOf(vignette))
        for (i in 0 until 5) {
            val c = colors.getOrElse(i) { colors.last() }
            add("c$i" to floatArrayOf(c.red, c.green, c.blue, 1f))
        }
    }

    override fun equals(other: Any?): Boolean = other is ShaderSpec && other.key == key && other.variant == variant &&
        other.seed == seed && other.colors == colors && other.unit == unit && other.grain == grain && other.vignette == vignette
    override fun hashCode(): Int = ((key.hashCode() * 31 + seed.hashCode()) * 31 + colors.hashCode()) * 31 + unit.hashCode()
}

private class BackdropBrush(val spec: ShaderSpec) : ShaderBrush() {
    override fun createShader(size: Size): Shader {
        val fx = effect(spec.program)
        if (fx == null) {
            return (Brush.linearGradient(spec.fallback, Offset.Zero, Offset(size.width, size.height)) as ShaderBrush).createShader(size)
        }
        val b = RuntimeShaderBuilder(fx)
        for ((name, v) in spec.uniforms(size.width, size.height)) when (v.size) {
            1 -> b.uniform(name, v[0])
            2 -> b.uniform(name, v[0], v[1])
            else -> b.uniform(name, v[0], v[1], v[2], v[3])
        }
        return b.makeShader().asComposeShader()
    }
    override fun equals(other: Any?): Boolean = other is BackdropBrush && other.spec == spec
    override fun hashCode(): Int = spec.hashCode()
}

/** Shader program + uniforms for [backdrop] with [look]'s grain/vignette. [unit] = px per dp of the target canvas. */
fun backdropSpec(backdrop: Backdrop, look: Look, unit: Float): ShaderSpec {
    fun spec(p: Program, variant: Float, seed: Float, colors: List<Color>, fallback: List<Color>) =
        ShaderSpec(p.name, PRELUDE + SOURCES.getValue(p), unit, seed, variant, look.grain, look.vignette, colors, fallback)
    return when (backdrop) {
        is Backdrop.Wall -> {
            val w = Wallpapers.get(backdrop.id)
            spec(w.program, w.variant, (backdrop.seed and 0x3FF).toFloat(), backdrop.palette.colors, backdrop.palette.colors.take(3))
        }
        is Backdrop.Solid -> spec(Program.Plain, 0f, 0f, listOf(backdrop.color), listOf(backdrop.color, backdrop.color))
        is Backdrop.Gradient -> {
            val cs = backdrop.colors.take(3).ifEmpty { listOf(Color.Gray) }
            spec(Program.Plain, if (cs.size >= 3) 2f else 1f, backdrop.angle, cs + List(5 - cs.size) { cs.last() }, if (cs.size < 2) cs + cs else cs)
        }
    }
}

fun backdropBrush(backdrop: Backdrop, look: Look, unit: Float): Brush = BackdropBrush(backdropSpec(backdrop, look, unit))

/**
 * Optional fast path for drawing backdrops (export: the GPU renders the visible region, because
 * Skia's CPU interpreter is far too slow for these shaders). Returns false to fall back to the brush.
 */
fun interface BackdropPainter {
    fun paint(scope: DrawScope, spec: ShaderSpec): Boolean
}

val LocalBackdropPainter = androidx.compose.runtime.staticCompositionLocalOf<BackdropPainter?> { null }

fun DrawScope.paintBackdrop(backdrop: Backdrop, look: Look, painter: BackdropPainter?) {
    val spec = backdropSpec(backdrop, look, density)
    if (painter == null || !painter.paint(this, spec)) drawRect(BackdropBrush(spec))
}

/** Representative color under the card (for contrast decisions and the JPEG background). */
fun Backdrop.averageColor(): Color = when (this) {
    is Backdrop.Solid -> color
    is Backdrop.Gradient -> colors.reduce { a, b -> mix(a, b, 0.5f) }
    is Backdrop.Wall -> {
        val w = Wallpapers.get(id)
        when (w.program) {
            Program.Aurora, Program.Night -> mix(palette.colors[0], palette.colors[1], 0.5f)
            Program.Paper -> palette.colors[0]
            else -> palette.colors.reduce { a, b -> mix(a, b, 0.35f) }
        }
    }
}

/** Unit vector pointing where the shadow falls (away from the light). */
fun shadowDirection(lightAngle: Float): Offset {
    val r = (lightAngle + 180f) * PI.toFloat() / 180f
    return Offset(cos(r), sin(r))
}



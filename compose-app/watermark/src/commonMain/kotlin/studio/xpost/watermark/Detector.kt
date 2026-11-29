package studio.xpost.watermark

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Blind decoder: no knowledge of the original scale or crop.
 *
 *  1. Luminance of a central region (bounded size; coarser pyramid levels for big cells/images).
 *  2. Tile period: autocorrelation (via FFT) of a high-passed, clipped residual. The repeated tile
 *     gives peaks at lags (Lx, 0) and (0, Ly); harmonics k*L refine L to sub-pixel precision.
 *  3. Fold: every pixel's residual is accumulated at its position modulo the tile period into a
 *     32*K x 32*K grid, summing hundreds of tiles and averaging the host image away.
 *  4. Offset: the known sync cells are correlated with the folded tile over all 32 x 32 cyclic
 *     shifts and K x K sub-cell phases (this is what makes crops work). The period is then
 *     fine-tuned around the estimate by maximising the sync correlation.
 *  5. Payload: soft values of the data cells -> soft Viterbi -> CRC-24 check.
 */
internal object Detector {
    private const val N = Tile.N
    private const val K = 4 // sub-bins per cell in the fold
    private const val M = N * K
    private const val REGION_SHORT = 2048
    private const val REGION_LONG = 4096
    private const val MIN_SYNC_Z = 4.0
    /** Cell centres carry more signal than their edges after blur/resampling. */
    private val BIN_WEIGHT = DoubleArray(K * K) { val a = it % K; val b = it / K; (if (a == 0 || a == K - 1) 0.6 else 1.0) * (if (b == 0 || b == K - 1) 0.6 else 1.0) }

    /** Sync strength above which a failed payload decode is retried with other cell readouts. */
    private const val RETRY_Z = 5.0
    /** Alternative in-cell weightings for the retry: centre bins only, and uniform. */
    private val CENTER_WEIGHT = DoubleArray(K * K) { val a = it % K; val b = it / K; if (a in 1..K - 2 && b in 1..K - 2) 1.0 else 0.0 }
    private val UNIFORM_WEIGHT = DoubleArray(K * K) { 1.0 }

    /** Retry switch (CLI experiments). */
    internal var retry = true

    /** Diagnostics hook (CLI/tests). */
    var debug: ((String) -> Unit)? = null

    fun decode(rgba: ByteArray, w: Int, h: Int): WatermarkResult? {
        require(rgba.size >= w * h * 4)
        for (f in intArrayOf(1, 2, 4)) {
            val (maxW, maxH) = if (w >= h) REGION_LONG to REGION_SHORT else REGION_SHORT to REGION_LONG
            val regW = min(w, maxW * f) / f * f
            val regH = min(h, maxH * f) / f * f
            val lw = regW / f
            val lh = regH / f
            if (min(lw, lh) < 128) {
                if (f == 1) return null else break
            }
            val y = lumaRegion(rgba, w, (w - regW) / 2, (h - regH) / 2, lw, lh, f)
            debug?.invoke("level f=$f region ${lw}x$lh")
            val r = tryDecode(y, lw, lh) ?: continue
            return r.copy(cellPx = max(1, (r.cellPx * f.toDouble() / 1000).roundToInt()))
        }
        return null
    }

    /** Box-downsampled luminance of a region (f x f pixels per output sample). */
    private fun lumaRegion(rgba: ByteArray, w: Int, x0: Int, y0: Int, lw: Int, lh: Int, f: Int): FloatArray {
        val out = FloatArray(lw * lh)
        val inv = 1f / (f * f)
        for (ly in 0 until lh) {
            for (lx in 0 until lw) {
                var s = 0
                for (dy in 0 until f) {
                    var i = ((y0 + ly * f + dy) * w + x0 + lx * f) * 4
                    for (dx in 0 until f) { s += Watermark.luma(rgba, i); i += 4 }
                }
                out[ly * lw + lx] = s * inv
            }
        }
        return out
    }

    private class Period(val lx: Double, val ly: Double, val score: Double)
    private class Align(val px: Int, val py: Int, val sx: Int, val sy: Int, val z: Double, val cells: DoubleArray, val sigma: Double)

    /** Returns a result whose cellPx is (cell size * 1000) at this level; the caller rescales. */
    private fun tryDecode(y: FloatArray, w: Int, h: Int): WatermarkResult? {
        val residuals = HashMap<Int, FloatArray>()
        val first = findPeriods(y, w, h, padded = false)
        tryPeriods(y, w, h, first, residuals)?.let { return it }
        // Window just below a power of two: also search longer lags with a zero-padded window
        // (less precise periods, so only as a fallback), skipping periods already tried.
        if (min(min(w, h), 1024) and (min(min(w, h), 1024) - 1) == 0) return null
        val more = findPeriods(y, w, h, padded = true).filter { p -> first.none { abs(it.lx - p.lx) < 0.5 && abs(it.ly - p.ly) < 0.5 } }
        return tryPeriods(y, w, h, more, residuals)
    }

    private fun tryPeriods(y: FloatArray, w: Int, h: Int, periods: List<Period>, residuals: HashMap<Int, FloatArray>): WatermarkResult? {
        for (p in periods) {
            val cell = (p.lx + p.ly) / 2 / N
            val rad = max(1, cell.roundToInt())
            val res = residuals.getOrPut(rad) { residual(y, w, h, rad) }
            var lx = p.lx
            var ly = p.ly
            var best = align(fold(res, w, h, lx, ly)) ?: continue
            debug?.invoke("cand lx=${p.lx} ly=${p.ly} score=${p.score} z=${best.z}")
            if (best.z < MIN_SYNC_Z) continue
            // Fine-tune each period so the misregistration across the region stays well below a cell.
            for (axis in 0..1) {
                val l = if (axis == 0) lx else ly
                val span = if (axis == 0) w else h
                val step = l * l / (6.0 * N * span)
                var bestL = l
                for (k in -6..6) {
                    if (k == 0) continue
                    val cand = l + k * step
                    val a = align(if (axis == 0) fold(res, w, h, cand, ly) else fold(res, w, h, lx, cand), best) ?: continue
                    if (a.z > best.z) { best = a; bestL = cand }
                }
                if (axis == 0) lx = bestL else ly = bestL
            }
            var d = decodePayload(best)
            if (d == null && retry && best.z >= RETRY_Z) {
                // Clear sync but no CRC: the sync-maximising period can be a little off at low SNR
                // (misregistration across the region costs payload energy). Try a small grid of
                // periods around it (half refinement steps), each with neighbouring phases/weights.
                val hx = lx * lx / (12.0 * N * w)
                val hy = ly * ly / (12.0 * N * h)
                val grid = ArrayList<Pair<Int, Int>>()
                for (j in -2..2) for (i in -2..2) grid += i to j
                grid.sortBy { (i, j) -> i * i + j * j }
                for ((i, j) in grid) {
                    val f = fold(res, w, h, lx + i * hx, ly + j * hy)
                    val a = if (i == 0 && j == 0) best else align(f, best) ?: continue
                    d = (if (i == 0 && j == 0) null else decodePayload(a)) ?: retryPayload(f, a)
                    if (d != null) { lx += i * hx; ly += j * hy; break }
                }
            }
            debug?.invoke("  refined lx=$lx ly=$ly z=${best.z} crc=${d != null}")
            if (d == null) continue
            val cellMilli = ((lx + ly) / 2 / N * 1000).roundToInt()
            return WatermarkResult(d.id, d.agreement, cellMilli)
        }
        return null
    }

    // ------------------------------------------------------------------ period estimation

    /**
     * Candidate tile periods from square windows of n px. Unpadded, n = s is the largest power of
     * two that fits and lags up to s/2 are searched. Padded, n is the full short side, zero-padded
     * to the next power of two s, so a period up to ~n/2 is found even when n is just below a
     * power of two (e.g. a 1x export cropped to 505 px, 128 px tiles).
     */
    private fun findPeriods(y: FloatArray, w: Int, h: Int, padded: Boolean): List<Period> {
        var n = min(min(w, h), 1024)
        if (n < 128) return emptyList()
        var s = 1
        while (s < n) s *= 2
        if (!padded && s > n) { s /= 2; n = s }
        // High-pass residual (pixel minus its 3x3 mean), clipped so strong edges don't dominate.
        val hp = FloatArray(w * h)
        for (yy in 1 until h - 1) for (xx in 1 until w - 1) {
            val i = yy * w + xx
            var m = 0f
            for (dy in -1..1) for (dx in -1..1) m += y[i + dy * w + dx]
            hp[i] = y[i] - m / 9f
        }
        localNormalize(hp, w, h, 4)
        debug?.invoke("hp done")

        val fft = Fft(s)
        val power = DoubleArray(s * s)
        val re = DoubleArray(s * s)
        val im = DoubleArray(s * s)
        val hann = DoubleArray(n) { 0.5 - 0.5 * cos(2 * PI * (it + 0.5) / n) }
        val long = max(w, h)
        val windows = min(3, max(1, long / n))
        for (wi in 0 until windows) {
            val (ox, oy) = if (w >= h) {
                ((w - n) * (wi + 0.5) / windows).toInt().coerceIn(0, w - n) to (h - n) / 2
            } else {
                (w - n) / 2 to ((h - n) * (wi + 0.5) / windows).toInt().coerceIn(0, h - n)
            }
            re.fill(0.0)
            im.fill(0.0)
            for (r in 0 until n) for (c in 0 until n) re[r * s + c] = hp[(oy + r) * w + ox + c] * hann[r] * hann[c]
            fft.transform2d(re, im, false)
            for (i in 0 until s * s) power[i] += re[i] * re[i] + im[i] * im[i]
        }
        debug?.invoke("fft windows done")
        whiten(power, s)
        for (i in 0 until s * s) { re[i] = power[i]; im[i] = 0.0 }
        fft.transform2d(re, im, true)
        val a0 = re[0]
        if (a0 <= 0) return emptyList()
        // Average the two lag directions (A is symmetric) on each axis.
        val ax = DoubleArray(s / 2) { l -> re[l] / a0 }
        val ay = DoubleArray(s / 2) { l -> re[l * s] / a0 }

        debug?.invoke("autocorr done")
        val lMin = (N * 1.15).toInt()
        val lMax = s / 2 - 3
        if (lMax <= lMin + 2) return emptyList()
        debug?.invoke("ax: " + (lMin..lMax).sortedByDescending { ax[it] }.take(12).joinToString { "$it:${(ax[it] * 1000).roundToInt()}" })
        debug?.invoke("ay: " + (lMin..lMax).sortedByDescending { ay[it] }.take(12).joinToString { "$it:${(ay[it] * 1000).roundToInt()}" })
        val cx = axisCandidates(ax, lMin, lMax)
        val cy = axisCandidates(ay, lMin, lMax)
        // A real tile lattice also has peaks on the diagonals (Lx, +-Ly); host periodicities
        // (text lines, letter pitch) usually live on one axis only.
        fun at(dx: Double, dy: Double): Double {
            val x0 = dx.roundToInt(); val y0 = dy.roundToInt()
            var m = Double.NEGATIVE_INFINITY
            for (j in -1..1) for (i in -1..1) {
                val xx = ((x0 + i) % s + s) % s; val yy = ((y0 + j) % s + s) % s
                m = max(m, re[yy * s + xx] / a0)
            }
            return m
        }
        val sd = (axisSd(ax, lMin, lMax) + axisSd(ay, lMin, lMax)) / 2
        val pairs = ArrayList<Period>()
        fun pair(lx: Double, ly: Double) {
            if (lx / ly !in 0.8..1.25) return
            if (pairs.any { abs(it.lx - lx) < 0.5 && abs(it.ly - ly) < 0.5 }) return
            if (lx >= s / 2.0 - 1 || ly >= s / 2.0 - 1) return
            val sc = (at(lx, 0.0) + at(0.0, ly) + at(lx, ly) + at(lx, -ly)) / sd
            pairs += Period(lx, ly, sc)
        }
        for (a in cx) for (b in cy) pair(a, b)
        for (a in cx) pair(a, a)
        for (b in cy) pair(b, b)
        pairs.sortByDescending { it.score }
        return pairs.take(10)
    }

    /**
     * Spectral whitening: the host's spectrum is smooth (plus long lines from horizontal/vertical
     * edges such as text baselines and card borders), while the tile shows up as a lattice of sharp
     * peaks. Dividing by a local mean of the power keeps the peaks and flattens the host; the
     * fx = 0 / fy = 0 lines are dropped since they only carry axis-aligned edges.
     */
    private fun whiten(p: DoubleArray, s: Int) {
        val r = 4
        // Separable box mean with wrap-around (the spectrum is periodic).
        val tmp = DoubleArray(s * s)
        for (y in 0 until s) {
            var acc = 0.0
            for (x in -r..r) acc += p[y * s + (x + s) % s]
            for (x in 0 until s) {
                tmp[y * s + x] = acc
                acc += p[y * s + (x + r + 1) % s] - p[y * s + (x - r + s) % s]
            }
        }
        val mean = DoubleArray(s * s)
        for (x in 0 until s) {
            var acc = 0.0
            for (y in -r..r) acc += tmp[((y + s) % s) * s + x]
            for (y in 0 until s) {
                mean[y * s + x] = acc
                acc += tmp[((y + r + 1) % s) * s + x] - tmp[((y - r + s) % s) * s + x]
            }
        }
        var floor = 0.0
        for (v in mean) floor += v
        floor = floor / mean.size * 1e-3
        for (y in 0 until s) for (x in 0 until s) {
            val i = y * s + x
            val axis = x <= 1 || x >= s - 1 || y <= 1 || y >= s - 1
            p[i] = if (axis) 0.0 else p[i] / (mean[i] + floor)
        }
    }

    private fun axisSd(a: DoubleArray, lMin: Int, lMax: Int): Double {
        var mean = 0.0
        var sq = 0.0
        for (l in lMin..lMax) { mean += a[l]; sq += a[l] * a[l] }
        val cnt = lMax - lMin + 1
        mean /= cnt
        return sqrt(max(1e-12, sq / cnt - mean * mean))
    }

    /** Refined periods of the top peaks of one autocorrelation axis. */
    private fun axisCandidates(a: DoubleArray, lMin: Int, lMax: Int): List<Double> {
        fun sm(l: Int) = if (l + 1 >= a.size) 0.0 else a[l] + 0.5 * (a[l - 1] + a[l + 1])
        val score = DoubleArray(lMax + 2) { l ->
            if (l < lMin || l > lMax) Double.NEGATIVE_INFINITY
            else {
                // Tile fundamentals have no peaks at L/2 or L/3; multiples of a host period (text line pitch) do.
                var sub = Double.NEGATIVE_INFINITY
                for (d in 2..3) {
                    val q = l / d
                    if (q >= 4) sub = max(sub, max(sm(q), sm(q + 1)))
                }
                sm(l) + (if (2 * l <= lMax) 0.5 * sm(2 * l) else 0.25 * sm(l)) - max(0.0, sub)
            }
        }
        val peaks = ArrayList<Pair<Int, Double>>()
        for (l in lMin..lMax) {
            if (score[l] >= score[l - 1] && score[l] > score[l + 1]) peaks += l to score[l]
        }
        peaks.sortByDescending { it.second }
        return peaks.take(8).map { (l, _) -> refine(a, l, lMax) }
    }

    /** Sub-pixel period from the highest harmonic still inside the window. */
    private fun refine(a: DoubleArray, l0: Int, lMax: Int): Double {
        var cur = parabolic(a, l0)
        var k = 2
        while ((k * cur + 3) < a.size - 1) {
            val c = (k * cur).roundToInt()
            var bi = c
            for (j in c - 2..c + 2) if (j > 0 && j < a.size - 1 && a[j] > a[bi]) bi = j
            if (bi <= 0 || bi >= a.size - 1) break
            cur = parabolic(a, bi) / k
            k++
        }
        return cur
    }

    private fun parabolic(a: DoubleArray, i: Int): Double {
        if (i <= 0 || i >= a.size - 1) return i.toDouble()
        val l = a[i - 1]; val c = a[i]; val r = a[i + 1]
        val den = l - 2 * c + r
        return if (den >= 0) i.toDouble() else i + 0.5 * (l - r) / den
    }

    // ------------------------------------------------------------------ fold + align

    /** Pixel minus the mean of a (2r+1)^2 box around it, clipped. */
    private fun residual(y: FloatArray, w: Int, h: Int, r: Int): FloatArray {
        val tmp = FloatArray(w * h)
        // Horizontal box sums.
        for (yy in 0 until h) {
            val row = yy * w
            var acc = 0f
            for (x in -r..r) acc += y[row + x.coerceIn(0, w - 1)]
            for (x in 0 until w) {
                tmp[row + x] = acc
                acc += y[row + (x + r + 1).coerceAtMost(w - 1)] - y[row + (x - r).coerceAtLeast(0)]
            }
        }
        val out = FloatArray(w * h)
        val inv = 1f / ((2 * r + 1) * (2 * r + 1))
        for (x in 0 until w) {
            var acc = 0f
            for (yy in -r..r) acc += tmp[yy.coerceIn(0, h - 1) * w + x]
            for (yy in 0 until h) {
                out[yy * w + x] = y[yy * w + x] - acc * inv
                acc += tmp[(yy + r + 1).coerceAtMost(h - 1) * w + x] - tmp[(yy - r).coerceAtLeast(0) * w + x]
            }
        }
        localNormalize(out, w, h, max(3, 2 * r))
        return out
    }

    /**
     * Divides by the local RMS (box of radius r): flat areas, where the residual is almost pure
     * watermark, count fully; text edges and photo detail (host noise) are scaled down. Then clips.
     */
    private fun localNormalize(v: FloatArray, w: Int, h: Int, r: Int) {
        val sq = FloatArray(w * h) { v[it] * v[it] }
        val m = boxMean(sq, w, h, r)
        for (i in v.indices) {
            val x = v[i] / sqrt(m[i] + 0.25f)
            v[i] = if (x > 2.5f) 2.5f else if (x < -2.5f) -2.5f else x
        }
    }

    private fun boxMean(v: FloatArray, w: Int, h: Int, r: Int): FloatArray {
        val tmp = FloatArray(w * h)
        for (yy in 0 until h) {
            val row = yy * w
            var acc = 0f
            for (x in -r..r) acc += v[row + x.coerceIn(0, w - 1)]
            for (x in 0 until w) {
                tmp[row + x] = acc
                acc += v[row + (x + r + 1).coerceAtMost(w - 1)] - v[row + (x - r).coerceAtLeast(0)]
            }
        }
        val out = FloatArray(w * h)
        val inv = 1f / ((2 * r + 1) * (2 * r + 1))
        for (x in 0 until w) {
            var acc = 0f
            for (yy in -r..r) acc += tmp[yy.coerceIn(0, h - 1) * w + x]
            for (yy in 0 until h) {
                out[yy * w + x] = acc * inv
                acc += tmp[(yy + r + 1).coerceAtMost(h - 1) * w + x] - tmp[(yy - r).coerceAtLeast(0) * w + x]
            }
        }
        return out
    }

    /** Clips to +-3x the median absolute value (bounded to [lo, hi]). */
    private fun clipRobust(v: FloatArray, lo: Float, hi: Float) {
        val hist = IntArray(256)
        var n = 0
        for (x in v) { val b = (abs(x) * 4).toInt(); hist[if (b > 255) 255 else b]++; n++ }
        var acc = 0
        var med = 0f
        for (b in 0 until 256) { acc += hist[b]; if (acc * 2 >= n) { med = (b + 0.5f) / 4; break } }
        val t = (3 * med).coerceIn(lo, hi)
        for (i in v.indices) { val x = v[i]; if (x > t) v[i] = t else if (x < -t) v[i] = -t }
    }

    private fun fold(res: FloatArray, w: Int, h: Int, lx: Double, ly: Double): DoubleArray {
        val bx = IntArray(w) { x -> val f = (x + 0.5) / lx; ((f - floor(f)) * M).toInt().coerceIn(0, M - 1) }
        val acc = DoubleArray(M * M)
        val cnt = IntArray(M * M)
        for (yy in 0 until h) {
            val f = (yy + 0.5) / ly
            val by = ((f - floor(f)) * M).toInt().coerceIn(0, M - 1) * M
            val row = yy * w
            for (x in 0 until w) {
                val k = by + bx[x]
                acc[k] += res[row + x]
                cnt[k]++
            }
        }
        for (i in acc.indices) if (cnt[i] > 0) acc[i] /= cnt[i]
        return acc
    }

    /** Best sub-cell phase and cyclic tile shift for the sync pattern (near `near`, if given). */
    private fun align(f: DoubleArray, near: Align? = null): Align? {
        var best: Align? = null
        val cells = DoubleArray(N * N)
        for (py in 0 until K) for (px in 0 until K) {
            for (j in 0 until N) for (i in 0 until N) {
                var s = 0.0
                for (b in 0 until K) {
                    val row = ((j * K + py + b) % M) * M
                    for (a in 0 until K) s += BIN_WEIGHT[b * K + a] * f[row + (i * K + px + a) % M]
                }
                cells[j * N + i] = s
            }
            var e = 0.0
            for (v in cells) e += v * v
            val sigma = sqrt(e / cells.size)
            if (sigma <= 0) continue
            val sys = if (near == null) 0 until N else (near.sy - 1)..(near.sy + 1)
            val sxs = if (near == null) 0 until N else (near.sx - 1)..(near.sx + 1)
            for (syy in sys) for (sxx in sxs) {
                val sy = (syy + N) % N
                val sx = (sxx + N) % N
                var corr = 0.0
                for (k in 0 until Tile.SYNC) {
                    val t = Tile.syncCell[k]
                    val ty = t / N
                    val tx = t - ty * N
                    corr += Tile.syncSign[k] * cells[((ty - sy + N) % N) * N + (tx - sx + N) % N]
                }
                val z = corr / (sigma * sqrt(Tile.SYNC.toDouble()))
                if (best == null || z > best.z) best = Align(px, py, sx, sy, z, cells.copyOf(), sigma)
            }
        }
        return best
    }

    /** Cell sums of the folded tile at sub-cell phase (px, py), which may lie outside [0, K). */
    private fun cellsAt(f: DoubleArray, px: Int, py: Int, weight: DoubleArray): DoubleArray {
        val cells = DoubleArray(N * N)
        for (j in 0 until N) for (i in 0 until N) {
            var s = 0.0
            for (b in 0 until K) {
                val row = (((j * K + py + b) % M + M) % M) * M
                for (a in 0 until K) s += weight[b * K + a] * f[row + ((i * K + px + a) % M + M) % M]
            }
            cells[j * N + i] = s
        }
        return cells
    }

    /**
     * The sync peak can sit one sub-bin off the best phase for the payload (blur, resampling, JPEG
     * block edges), and heavily filtered images keep more signal in cell centres. When the CRC
     * fails despite a clear sync peak, try neighbouring phases and other in-cell weightings. Each
     * attempt is still CRC-24 checked (2^-24 false accepts per attempt; with the period grid in
     * [tryPeriods] up to 25 x 27 attempts, and only after a sync peak of z >= [RETRY_Z], which the
     * max over 16k alignments of an unmarked image exceeds well under 1% of the time).
     */
    private fun retryPayload(f: DoubleArray, a: Align): Codec.Decoded? {
        for (weight in arrayOf(BIN_WEIGHT, CENTER_WEIGHT, UNIFORM_WEIGHT)) {
            for (dy in -1..1) for (dx in -1..1) {
                if (weight === BIN_WEIGHT && dx == 0 && dy == 0) continue
                val cells = cellsAt(f, a.px + dx, a.py + dy, weight)
                var e = 0.0
                for (v in cells) e += v * v
                val sigma = sqrt(e / cells.size)
                if (sigma <= 0) continue
                val d = decodePayload(Align(a.px + dx, a.py + dy, a.sx, a.sy, a.z, cells, sigma))
                if (d != null) { debug?.invoke("  retry ok dx=$dx dy=$dy"); return d }
            }
        }
        return null
    }

    private fun decodePayload(a: Align): Codec.Decoded? {
        val soft = DoubleArray(Codec.CODED_BITS)
        for (k in 0 until Tile.DATA) {
            val t = Tile.dataCell[k]
            val ty = t / N
            val tx = t - ty * N
            soft[Tile.dataBit[k]] += Tile.dataChip[k] * a.cells[((ty - a.sy + N) % N) * N + (tx - a.sx + N) % N] / a.sigma
        }
        return Codec.decode(soft)
    }
}

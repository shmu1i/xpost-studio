package studio.xpost.watermark

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** Minimal in-place radix-2 complex FFT, plus a 2D transform over an n x n grid. */
internal class Fft(val n: Int) {
    private val levels: Int
    private val cosT = DoubleArray(n / 2)
    private val sinT = DoubleArray(n / 2)
    private val rev = IntArray(n)

    init {
        require(n >= 2 && n and (n - 1) == 0) { "n must be a power of two" }
        var l = 0
        while (1 shl l < n) l++
        levels = l
        for (i in 0 until n / 2) {
            cosT[i] = cos(2 * PI * i / n)
            sinT[i] = sin(2 * PI * i / n)
        }
        for (i in 0 until n) {
            var x = i
            var r = 0
            repeat(levels) { r = (r shl 1) or (x and 1); x = x ushr 1 }
            rev[i] = r
        }
    }

    /** Transforms re/im[off, off + n*stride) with the given stride. inverse = conjugate twiddles (unscaled). */
    fun transform(re: DoubleArray, im: DoubleArray, off: Int, stride: Int, inverse: Boolean) {
        for (i in 0 until n) {
            val j = rev[i]
            if (j > i) {
                val a = off + i * stride
                val b = off + j * stride
                var t = re[a]; re[a] = re[b]; re[b] = t
                t = im[a]; im[a] = im[b]; im[b] = t
            }
        }
        var size = 2
        while (size <= n) {
            val half = size / 2
            val step = n / size
            var i = 0
            while (i < n) {
                var k = 0
                for (j in i until i + half) {
                    val a = off + j * stride
                    val b = off + (j + half) * stride
                    val c = cosT[k]
                    val s = if (inverse) sinT[k] else -sinT[k]
                    val tr = re[b] * c - im[b] * s
                    val ti = re[b] * s + im[b] * c
                    re[b] = re[a] - tr; im[b] = im[a] - ti
                    re[a] += tr; im[a] += ti
                    k += step
                }
                i += size
            }
            size *= 2
        }
    }

    private val colRe = DoubleArray(n)
    private val colIm = DoubleArray(n)

    fun transform2d(re: DoubleArray, im: DoubleArray, inverse: Boolean) {
        for (r in 0 until n) transform(re, im, r * n, 1, inverse)
        // Columns via a contiguous scratch copy (much faster than strided access).
        for (c in 0 until n) {
            for (r in 0 until n) { colRe[r] = re[r * n + c]; colIm[r] = im[r * n + c] }
            transform(colRe, colIm, 0, 1, inverse)
            for (r in 0 until n) { re[r * n + c] = colRe[r]; im[r * n + c] = colIm[r] }
        }
    }
}

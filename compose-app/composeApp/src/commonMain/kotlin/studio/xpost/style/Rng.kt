package studio.xpost.style

/** Small deterministic PRNG (SplitMix32-style) so the same post + seed always gives the same look. */
class Rng(seed: Int) {
    private var s: Int = seed xor 0x5bd1e995.toInt()
    fun nextInt(): Int {
        s += 0x9e3779b9.toInt()
        var z = s
        z = (z xor (z ushr 16)) * 0x85ebca6b.toInt()
        z = (z xor (z ushr 13)) * 0xc2b2ae35.toInt()
        return z xor (z ushr 16)
    }
    /** Uniform in [0, 1). */
    fun next(): Float = (nextInt() ushr 8) / 16777216f
    fun range(a: Float, b: Float): Float = a + (b - a) * next()
    fun int(n: Int): Int = ((nextInt() ushr 1) % n)
    fun <T> pick(list: List<T>): T = list[int(list.size)]
    fun chance(p: Float): Boolean = next() < p
    /** Weighted pick; weights need not sum to 1. */
    fun <T> weighted(items: List<Pair<T, Float>>): T {
        val total = items.sumOf { it.second.toDouble() }.toFloat()
        var r = next() * total
        for ((v, w) in items) { r -= w; if (r <= 0f) return v }
        return items.last().first
    }
}

fun hashString(s: String): Int {
    var h = 0x811c9dc5.toInt()
    for (c in s) { h = (h xor c.code) * 0x01000193 }
    return h
}

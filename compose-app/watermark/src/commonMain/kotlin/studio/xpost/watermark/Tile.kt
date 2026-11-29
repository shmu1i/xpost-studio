package studio.xpost.watermark

/**
 * The watermark tile: N x N cells, repeated over the whole image. A fixed pseudo-random subset of
 * cells carries a known +/-1 sync pattern (used by the decoder to find the tile offset after crops);
 * the remaining cells carry the convolutionally coded payload, each multiplied by a +/-1 chip.
 * The layout is a constant of the format ("XS1"): changing the seed breaks old watermarks.
 */
internal object Tile {
    const val N = 32
    const val CELLS = N * N
    const val SYNC = 256
    const val DATA = CELLS - SYNC

    val syncCell = IntArray(SYNC)
    val syncSign = IntArray(SYNC)
    val dataCell = IntArray(DATA)
    val dataBit = IntArray(DATA)
    val dataChip = IntArray(DATA)

    init {
        var s = 0x58533131 // "XS11"
        fun next(): Int {
            s = s xor (s shl 13); s = s xor (s ushr 17); s = s xor (s shl 5)
            return s
        }
        val perm = IntArray(CELLS) { it }
        for (i in CELLS - 1 downTo 1) {
            val j = ((next().toLong() and 0xFFFFFFFFL) % (i + 1)).toInt()
            val t = perm[i]; perm[i] = perm[j]; perm[j] = t
        }
        for (k in 0 until SYNC) {
            syncCell[k] = perm[k]
            syncSign[k] = if (next() and 0x100 != 0) 1 else -1
        }
        // Spread coded bits so every bit gets cells far apart in the tile.
        val bitOrder = IntArray(DATA) { it % Codec.CODED_BITS }
        for (k in 0 until DATA) {
            dataCell[k] = perm[SYNC + k]
            dataBit[k] = bitOrder[k]
            dataChip[k] = if (next() and 0x100 != 0) 1 else -1
        }
    }

    /** +1/-1 per cell (index = ty * N + tx) for the given coded bits. */
    fun values(coded: IntArray): ByteArray {
        val v = ByteArray(CELLS)
        for (k in 0 until SYNC) v[syncCell[k]] = syncSign[k].toByte()
        for (k in 0 until DATA) v[dataCell[k]] = (dataChip[k] * (if (coded[dataBit[k]] == 0) 1 else -1)).toByte()
        return v
    }
}

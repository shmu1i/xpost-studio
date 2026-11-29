package studio.xpost.export

/** Minimal PNG chunk writer: inserts tEXt / iTXt metadata right after IHDR. */
object Png {
    private val SIGNATURE = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)

    private val CRC_TABLE = IntArray(256) { n ->
        var c = n
        repeat(8) { c = if (c and 1 != 0) (0xEDB88320.toInt() xor (c ushr 1)) else (c ushr 1) }
        c
    }

    fun crc32(bytes: ByteArray, from: Int = 0, to: Int = bytes.size): Int {
        var c = -1
        for (i in from until to) c = CRC_TABLE[(c xor bytes[i].toInt()) and 0xFF] xor (c ushr 8)
        return c.inv()
    }

    private fun chunk(type: String, data: ByteArray): ByteArray {
        val out = ByteArray(12 + data.size)
        putInt(out, 0, data.size)
        for (i in 0 until 4) out[4 + i] = type[i].code.toByte()
        data.copyInto(out, 8)
        putInt(out, 8 + data.size, crc32(out, 4, 8 + data.size))
        return out
    }

    private fun putInt(b: ByteArray, at: Int, v: Int) {
        b[at] = (v ushr 24).toByte(); b[at + 1] = (v ushr 16).toByte(); b[at + 2] = (v ushr 8).toByte(); b[at + 3] = v.toByte()
    }

    private fun readInt(b: ByteArray, at: Int): Int =
        ((b[at].toInt() and 0xFF) shl 24) or ((b[at + 1].toInt() and 0xFF) shl 16) or ((b[at + 2].toInt() and 0xFF) shl 8) or (b[at + 3].toInt() and 0xFF)

    /** tEXt: Latin-1 keyword and text. */
    fun tEXt(keyword: String, text: String): ByteArray {
        require(keyword.all { it.code in 32..126 } && keyword.length in 1..79)
        val k = keyword.encodeToByteArray()
        val t = ByteArray(text.length) { text[it].code.coerceAtMost(255).toByte() }
        return chunk("tEXt", k + byteArrayOf(0) + t)
    }

    /** iTXt: uncompressed UTF-8 text with empty language tag and translated keyword. */
    fun iTXt(keyword: String, text: String): ByteArray {
        val k = keyword.encodeToByteArray()
        return chunk("iTXt", k + byteArrayOf(0, 0, 0, 0, 0) + text.encodeToByteArray())
    }

    fun insertAfterIhdr(png: ByteArray, chunks: List<ByteArray>): ByteArray {
        require(png.size > 33 && png.copyOfRange(0, 8).contentEquals(SIGNATURE)) { "Not a PNG" }
        val ihdrLen = readInt(png, 8)
        val at = 8 + 12 + ihdrLen
        val extra = chunks.sumOf { it.size }
        val out = ByteArray(png.size + extra)
        png.copyInto(out, 0, 0, at)
        var p = at
        for (c in chunks) { c.copyInto(out, p); p += c.size }
        png.copyInto(out, p, at, png.size)
        return out
    }

    /** Parses chunk list (type, length) for verification. */
    fun listChunks(png: ByteArray): List<Pair<String, Int>> {
        val out = mutableListOf<Pair<String, Int>>()
        var p = 8
        while (p + 8 <= png.size) {
            val len = readInt(png, p)
            val type = (0 until 4).map { png[p + 4 + it].toInt().toChar() }.joinToString("")
            out += type to len
            p += 12 + len
        }
        return out
    }
}

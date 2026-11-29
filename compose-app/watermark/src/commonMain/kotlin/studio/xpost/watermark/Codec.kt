package studio.xpost.watermark

/**
 * Payload coding: 12 base64url chars (72 bits) + CRC-24 (24 bits) + 8 tail bits, protected by a
 * K=9, rate-1/3 convolutional code (generators 557/663/711 octal) with soft-decision Viterbi.
 * The CRC rejects random decodes (2^-24 per attempt, and the decoder only attempts a decode after
 * a strong sync correlation); the admin lookup of the 72-bit id in the export log is a second check.
 */
internal object Codec {
    const val ID_CHARS = 12
    const val INFO_BITS = ID_CHARS * 6 + 24 // 96
    private const val K = 9
    private const val TAIL = K - 1
    const val INPUT_BITS = INFO_BITS + TAIL // 104
    const val CODED_BITS = INPUT_BITS * 3 // 312
    private const val STATES = 1 shl (K - 1)
    private const val REG_MASK = (1 shl K) - 1

    private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    private val GEN = intArrayOf(0x16F, 0x1B3, 0x1C9) // 557, 663, 711 octal

    fun isValidId(id: String) = id.length == ID_CHARS && id.all { ALPHABET.indexOf(it) >= 0 }

    private fun idToBytes(id: String): ByteArray {
        require(isValidId(id)) { "exportId must be $ID_CHARS base64url characters" }
        val out = ByteArray(9)
        var acc = 0
        var n = 0
        var o = 0
        for (ch in id) {
            acc = (acc shl 6) or ALPHABET.indexOf(ch)
            n += 6
            if (n >= 8) {
                n -= 8
                out[o++] = (acc ushr n).toByte()
                acc = acc and ((1 shl n) - 1)
            }
        }
        return out
    }

    private fun bytesToId(b: ByteArray): String {
        val sb = StringBuilder()
        var acc = 0
        var n = 0
        for (i in 0 until 9) {
            acc = (acc shl 8) or (b[i].toInt() and 0xFF)
            n += 8
            while (n >= 6) {
                n -= 6
                sb.append(ALPHABET[(acc ushr n) and 63])
            }
            acc = acc and ((1 shl n) - 1)
        }
        return sb.toString()
    }

    /** CRC-24 (OpenPGP polynomial 0x864CFB, init 0xB704CE). */
    fun crc24(b: ByteArray, len: Int = b.size): Int {
        var c = 0xB704CE
        for (i in 0 until len) {
            c = c xor ((b[i].toInt() and 0xFF) shl 16)
            repeat(8) { c = c shl 1; if (c and 0x1000000 != 0) c = c xor 0x864CFB }
        }
        return c and 0xFFFFFF
    }

    private fun parity(x: Int): Int {
        var v = x
        v = v xor (v ushr 4)
        v = v xor (v ushr 2)
        v = v xor (v ushr 1)
        return v and 1
    }

    /** Info bits (MSB first): 9 id bytes then the CRC-24 of those bytes. */
    private fun infoBits(id: String): IntArray {
        val bytes = idToBytes(id)
        val crc = crc24(bytes)
        val all = bytes + byteArrayOf((crc ushr 16).toByte(), (crc ushr 8).toByte(), crc.toByte())
        return IntArray(INPUT_BITS) { i -> if (i < INFO_BITS) (all[i / 8].toInt() ushr (7 - i % 8)) and 1 else 0 }
    }

    private fun convEncode(input: IntArray): IntArray {
        val out = IntArray(input.size * 3)
        var reg = 0
        for ((t, bit) in input.withIndex()) {
            reg = ((reg shl 1) or bit) and REG_MASK
            for (k in 0 until 3) out[t * 3 + k] = parity(reg and GEN[k])
        }
        return out
    }

    /** Coded bits (0/1) for an export id. */
    fun encode(id: String): IntArray = convEncode(infoBits(id))

    class Decoded(val id: String, val agreement: Double)

    /**
     * Soft-decision Viterbi. `soft[i] > 0` means coded bit i is likely 0. Returns null unless the
     * CRC-24 matches.
     */
    fun decode(soft: DoubleArray): Decoded? {
        require(soft.size == CODED_BITS)
        val states = STATES
        val neg = -1e300
        var metric = DoubleArray(states) { if (it == 0) 0.0 else neg }
        var next = DoubleArray(states)
        val from = Array(INPUT_BITS) { ShortArray(states) }
        // Branch outputs for (state, bit): bitmask of 3 coded bits.
        val outs = IntArray(states * 2) { reg -> // reg = (state << 1) | bit
            (parity(reg and GEN[0]) shl 2) or (parity(reg and GEN[1]) shl 1) or parity(reg and GEN[2])
        }
        for (t in 0 until INPUT_BITS) {
            next.fill(neg)
            val s0 = soft[t * 3]; val s1 = soft[t * 3 + 1]; val s2 = soft[t * 3 + 2]
            val maxBit = if (t >= INFO_BITS) 0 else 1 // tail bits are zero
            for (s in 0 until states) {
                val m = metric[s]
                if (m <= neg) continue
                for (b in 0..maxBit) {
                    val o = outs[s * 2 + b]
                    val bm = (if (o and 4 != 0) -s0 else s0) + (if (o and 2 != 0) -s1 else s1) + (if (o and 1 != 0) -s2 else s2)
                    val ns = ((s shl 1) or b) and (STATES - 1)
                    val v = m + bm
                    if (v > next[ns]) { next[ns] = v; from[t][ns] = s.toShort() }
                }
            }
            val tmp = metric; metric = next; next = tmp
        }
        // Terminated in state 0: trace back.
        val bits = IntArray(INPUT_BITS)
        var s = 0
        for (t in INPUT_BITS - 1 downTo 0) {
            bits[t] = s and 1
            s = from[t][s].toInt() and (STATES - 1)
        }
        val bytes = ByteArray(12) { i -> var v = 0; for (k in 0 until 8) v = (v shl 1) or bits[i * 8 + k]; v.toByte() }
        val crc = crc24(bytes, 9)
        val got = ((bytes[9].toInt() and 0xFF) shl 16) or ((bytes[10].toInt() and 0xFF) shl 8) or (bytes[11].toInt() and 0xFF)
        if (crc != got) return null
        val re = convEncode(bits)
        var agree = 0
        for (i in 0 until CODED_BITS) if ((soft[i] > 0) == (re[i] == 0)) agree++
        return Decoded(bytesToId(bytes), agree.toDouble() / CODED_BITS)
    }
}

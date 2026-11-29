package studio.xpost.ui.card

import androidx.compose.runtime.staticCompositionLocalOf

fun compact(n: Long): String = when {
    n >= 1_000_000_000 -> trim1(n / 1e9) + "B"
    n >= 1_000_000 -> trim1(n / 1e6) + "M"
    n >= 1_000 -> trim1(n / 1e3) + "K"
    else -> n.toString()
}

fun grouped(n: Long): String = n.toString().reversed().chunked(3).joinToString(",").reversed()

private fun trim1(d: Double): String {
    val t = (d * 10).toLong()
    return if (t % 10 == 0L) (t / 10).toString() else "${t / 10}.${t % 10}"
}

fun duration(ms: Long): String {
    val s = (ms + 500) / 1000
    val h = s / 3600; val m = (s / 60) % 60; val sec = s % 60
    return if (h > 0) "$h:${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}" else "$m:${sec.toString().padStart(2, '0')}"
}

/** Formats post dates. The web layer provides one that uses the viewer's time zone. */
interface DateFormatter {
    /** "3:42 PM · Nov 28, 2026" */
    fun full(ms: Long): String
    /** "Nov 28" (or "Nov 28, 2024" for other years) */
    fun short(ms: Long): String
}

object UtcDates : DateFormatter {
    private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
    fun civil(ms: Long): IntArray {
        val days = ms.floorDiv(86_400_000L)
        val z = days + 719468
        val era = z.floorDiv(146097L)
        val doe = z - era * 146097
        val yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365
        val doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        val mp = (5 * doy + 2) / 153
        val d = doy - (153 * mp + 2) / 5 + 1
        val m = if (mp < 10) mp + 3 else mp - 9
        val y = yoe + era * 400 + if (m <= 2) 1 else 0
        val sec = ms.mod(86_400_000L) / 1000
        return intArrayOf(y.toInt(), m.toInt(), d.toInt(), (sec / 3600).toInt(), ((sec / 60) % 60).toInt())
    }
    fun fmt(c: IntArray, withTime: Boolean, withYear: Boolean = true): String {
        val (y, m, d, h, mi) = c.toList()
        val date = "${MONTHS[m - 1]} $d" + if (withYear) ", $y" else ""
        if (!withTime) return date
        val h12 = if (h % 12 == 0) 12 else h % 12
        return "$h12:${mi.toString().padStart(2, '0')} ${if (h < 12) "AM" else "PM"} · $date"
    }
    override fun full(ms: Long) = fmt(civil(ms), true)
    override fun short(ms: Long) = fmt(civil(ms), false)
}

/** Shifts by a fixed UTC offset (minutes east of UTC), computed by the web layer per timestamp. */
class OffsetDates(private val offsetMinutes: (Long) -> Int, private val nowYear: Int) : DateFormatter {
    private fun local(ms: Long) = UtcDates.civil(ms + offsetMinutes(ms) * 60_000L)
    override fun full(ms: Long) = UtcDates.fmt(local(ms), true)
    override fun short(ms: Long) = local(ms).let { UtcDates.fmt(it, false, withYear = it[0] != nowYear) }
}

val LocalDates = staticCompositionLocalOf<DateFormatter> { UtcDates }

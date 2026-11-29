package studio.xpost.ui.card

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp
import studio.xpost.model.VerifiedKind

internal fun icon(name: String, vp: Float, vararg paths: String, fill: Boolean = false, evenOdd: Boolean = false, color: Color = Color.Black) =
    ImageVector.Builder(name, 24.dp, 24.dp, vp, vp).apply {
        for (d in paths) {
            val nodes = PathParser().parsePathString(d).toNodes()
            if (fill) addPath(nodes, fill = SolidColor(color), pathFillType = if (evenOdd) PathFillType.EvenOdd else PathFillType.NonZero)
            else addPath(nodes, stroke = SolidColor(color), strokeLineWidth = 1.8f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
        }
    }.build()

object CardIcons {
    val XLogo = icon("x", 24f, "M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z", fill = true)
    val Reply = icon("reply", 24f, "M4 11.5c0-4 3.4-7 8-7h0.5c4.4 0 7.5 3.1 7.5 7 0 4.2-3.5 7-7.6 7H12v3c-4-1.8-8-5.3-8-10z")
    val Repost = icon("repost", 24f, "M5 7.5V17a1.5 1.5 0 0 0 1.5 1.5H13", "M2 10.5l3-3 3 3", "M19 16.5V7a1.5 1.5 0 0 0-1.5-1.5H11", "M22 13.5l-3 3-3-3")
    val Like = icon("like", 24f, "M12 20.2c-1.2-.9-8.6-5.9-8.6-11.2C3.4 6 5.6 3.9 8.2 3.9c1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1 2.6 0 4.8 2.1 4.8 5.1 0 5.3-7.4 10.3-8.6 11.2z")
    val People = icon("people", 24f, "M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M17 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z", "M2.5 19.5c.5-3.5 3.2-5.5 6.5-5.5s6 2 6.5 5.5", "M15 14.5c3 0 5.5 1.5 6 4.5")
    val Bookmark = icon("bookmark", 24f, "M6 3.5h12a.5.5 0 0 1 .5.5v16.6l-6.5-4.4-6.5 4.4V4a.5.5 0 0 1 .5-.5z")

    private const val BADGE = "M20.396 11c-.018-.646-.215-1.275-.57-1.816-.354-.54-.852-.972-1.438-1.246.223-.607.27-1.264.14-1.897-.131-.634-.437-1.218-.882-1.687-.47-.445-1.053-.75-1.687-.882-.633-.13-1.29-.083-1.897.14-.273-.587-.704-1.086-1.245-1.44S11.647 1.62 11 1.604c-.646.017-1.273.213-1.813.568s-.969.854-1.24 1.44c-.608-.223-1.267-.272-1.902-.14-.635.13-1.22.436-1.69.882-.445.47-.749 1.055-.878 1.688-.13.633-.08 1.29.144 1.896-.587.274-1.087.705-1.443 1.245-.356.54-.555 1.17-.574 1.817.02.647.218 1.276.574 1.817.356.54.856.972 1.443 1.245-.224.606-.274 1.263-.144 1.896.13.634.433 1.218.877 1.688.47.443 1.054.747 1.687.878.633.132 1.29.084 1.897-.136.274.586.705 1.084 1.246 1.439.54.354 1.17.551 1.816.569.647-.016 1.276-.213 1.817-.567s.972-.854 1.245-1.44c.604.239 1.266.296 1.903.164.636-.132 1.22-.447 1.68-.907.46-.46.776-1.044.908-1.681s.075-1.299-.165-1.903c.586-.274 1.084-.705 1.439-1.246.354-.54.551-1.17.569-1.816zM9.662 14.85l-3.429-3.428 1.293-1.302 2.072 2.072 4.4-4.794 1.347 1.246z"
    private val badges = mapOf(
        VerifiedKind.Blue to icon("vb", 22f, BADGE, fill = true, evenOdd = true, color = Color(0xFF1D9BF0)),
        VerifiedKind.Gold to icon("vg", 22f, BADGE, fill = true, evenOdd = true, color = Color(0xFFD18800)),
        VerifiedKind.Grey to icon("vgr", 22f, BADGE, fill = true, evenOdd = true, color = Color(0xFF829AAB)),
    )
    fun badge(kind: VerifiedKind): ImageVector? = badges[kind]
}

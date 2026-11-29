package studio.xpost.ui

import studio.xpost.ui.card.icon

/** Simple line icons for the app chrome (24px grid, 1.8px stroke). */
object AppIcons {
    val Paste = icon("paste", 24f, "M9 4.5h6", "M9 3h6a1 1 0 0 1 1 1v1.5a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M16 4.5h1.5A1.5 1.5 0 0 1 19 6v13.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5V6a1.5 1.5 0 0 1 1.5-1.5H8", "M9 12h6M9 15.5h4")
    val Arrow = icon("go", 24f, "M5 12h14", "M13 6l6 6-6 6")
    val Back = icon("back", 24f, "M19 12H5", "M11 6l-6 6 6 6")
    val Close = icon("close", 24f, "M6 6l12 12M18 6L6 18")
    val Save = icon("save", 24f, "M12 4v11", "M7 10.5l5 5 5-5", "M5 19.5h14")
    val Share = icon("share", 24f, "M12 15V4", "M7.5 8.5L12 4l4.5 4.5", "M6 12v6.5A1.5 1.5 0 0 0 7.5 20h9a1.5 1.5 0 0 0 1.5-1.5V12")
    val Copy = icon("copy", 24f, "M9 9h9.5A1.5 1.5 0 0 1 20 10.5V19a1.5 1.5 0 0 1-1.5 1.5H10A1.5 1.5 0 0 1 8.5 19v-8.5A1.5 1.5 0 0 1 10 9z", "M15.5 9V5.5A1.5 1.5 0 0 0 14 4H5.5A1.5 1.5 0 0 0 4 5.5V14a1.5 1.5 0 0 0 1.5 1.5H8.5")
    val Tune = icon("tune", 24f, "M4 7h9M17 7h3M4 17h3M11 17h9", "M15 4.5v5", "M9 14.5v5")
    val Eye = icon("eye", 24f, "M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z", "M12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z")
    val Shuffle = icon("shuffle", 24f, "M4 7h3.5c4 0 5 10 9 10H20", "M4 17h3.5c1.6 0 2.7-1.6 3.6-3.6", "M13 9.6c.9-1.4 2-2.6 3.5-2.6H20", "M17.5 4.5L20 7l-2.5 2.5", "M17.5 14.5L20 17l-2.5 2.5")
    val Sun = icon("sun", 24f, "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4")
    val Moon = icon("moon", 24f, "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z")
    val Info = icon("info", 24f, "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 11v5.5", "M12 7.6v.2")
    val Check = icon("check", 24f, "M5 12.5l4.5 4.5L19 7.5")
    val Download = icon("download", 24f, "M12 4v11", "M7 10.5l5 5 5-5", "M5 19.5h14")
    val Sparkle = icon("auto", 24f, "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z", "M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z")
    val Square = icon("square", 24f, "M6 6h12v12H6z")
    val Story = icon("story", 24f, "M8 3.5h8a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 19V5A1.5 1.5 0 0 1 8 3.5z")
    val Wide = icon("wide", 24f, "M3.5 7.5h17v9h-17z")
    val Portrait = icon("portrait", 24f, "M6.5 5h11v14h-11z")
    val Banner = icon("banner", 24f, "M2.5 9.5h19v5h-19z")
    val Fit = icon("fit", 24f, "M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4")
    val Trash = icon("trash", 24f, "M4.5 7h15", "M9.5 7V5h5v2", "M6.5 7l1 12.5h9l1-12.5")
    val Warning = icon("warning", 24f, "M12 4l9 15.5H3z", "M12 10v4.5", "M12 17.2v.2")
    val Zoom = icon("zoom", 24f, "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z", "M15.5 15.5L20 20", "M8 10.5h5M10.5 8v5")
    val Reset = icon("reset", 24f, "M4.5 12a7.5 7.5 0 1 0 2.2-5.3", "M4.5 4v4h4")
    val Link = icon("link", 24f, "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1", "M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1")
}

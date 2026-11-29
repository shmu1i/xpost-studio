package studio.xpost

import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.window.ComposeViewport
import studio.xpost.platform.nowMs
import studio.xpost.platform.reportNum
import studio.xpost.ui.App

@OptIn(ExperimentalComposeUiApi::class)
fun main() {
    reportNum("mainMs", nowMs())
    ComposeViewport { App() }
}

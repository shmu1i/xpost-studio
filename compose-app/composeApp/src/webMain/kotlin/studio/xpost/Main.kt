package studio.xpost

import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.window.ComposeViewport
import org.jetbrains.compose.resources.configureWebResources
import studio.xpost.platform.assetUrl
import studio.xpost.platform.nowMs
import studio.xpost.platform.reportNum
import studio.xpost.ui.App

@OptIn(ExperimentalComposeUiApi::class)
fun main() {
    reportNum("mainMs", nowMs())
    // build-site.mjs moves fonts to content-hashed URLs and lists them in window.__xpsAssets.
    configureWebResources { resourcePathMapping { path -> assetUrl(path) ?: "./$path" } }
    ComposeViewport { App() }
}

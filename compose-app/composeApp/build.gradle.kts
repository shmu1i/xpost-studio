import org.jetbrains.kotlin.gradle.ExperimentalWasmDsl

plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.compose)
}

kotlin {
    @OptIn(ExperimentalWasmDsl::class)
    wasmJs {
        outputModuleName.set("composeApp")
        browser {
            commonWebpackConfig {
                outputFileName = "composeApp.js"
            }
        }
        binaries.executable()
    }

    // Compatibility fallback for browsers without Wasm GC (e.g. Safari < 18.2): same code, Kotlin/JS output.
    // `composeCompatibilityBrowserDistribution` packs both and picks one at load time.
    js {
        outputModuleName.set("composeApp")
        browser {
            commonWebpackConfig {
                outputFileName = "composeApp.js"
            }
        }
        binaries.executable()
    }

    sourceSets {
        commonMain.dependencies {
            implementation(libs.compose.runtime)
            implementation(libs.compose.foundation)
            implementation(libs.compose.ui)
            implementation(libs.compose.resources)
            implementation(libs.material3)
            implementation(libs.kotlinx.serialization.json)
            implementation(project(":watermark"))
        }
        webMain.dependencies {
            implementation(libs.kotlinx.browser)
        }
        all {
            languageSettings.optIn("org.jetbrains.compose.resources.ExperimentalResourceApi")
            languageSettings.optIn("kotlin.js.ExperimentalWasmJsInterop")
        }
    }
}

compose.resources {
    packageOfResClass = "studio.xpost.res"
    publicResClass = false
}

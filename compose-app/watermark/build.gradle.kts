import org.jetbrains.kotlin.gradle.ExperimentalWasmDsl

// Invisible watermark: pure Kotlin (no Compose), shared by the web app (wasmJs + js),
// the admin page / export Web Worker (js ES module, see :watermark:adminDecoder) and a JVM CLI + tests.
plugins {
    alias(libs.plugins.kotlin.multiplatform)
}

kotlin {
    jvm()

    js {
        outputModuleName.set("xps-watermark-core")
        browser()
        nodejs()
        useEsModules()
        binaries.library()
    }

    @OptIn(ExperimentalWasmDsl::class)
    wasmJs {
        browser()
    }

    sourceSets {
        jvmTest.dependencies {
            implementation(kotlin("test"))
        }
        all {
            languageSettings.optIn("kotlin.js.ExperimentalJsExport")
        }
    }
}

// --- JVM command line: ./gradlew :watermark:wm --args="decode /abs/image.png" -------------------
val jvmMainCompilation = kotlin.jvm().compilations.getByName("main")
tasks.register<JavaExec>("wm") {
    group = "watermark"
    description = "Watermark CLI: embed <in> <out.png> <exportId> <scale> | decode <image>... | bench"
    dependsOn(jvmMainCompilation.compileTaskProvider)
    classpath = files(jvmMainCompilation.output.allOutputs, jvmMainCompilation.runtimeDependencyFiles)
    mainClass.set("studio.xpost.watermark.CliKt")
    jvmArgs("-Xmx6g")
}

// --- Admin page / Web Worker module: build/admin-decoder/xps-watermark.mjs ----------------------
tasks.register<Copy>("adminDecoder") {
    group = "watermark"
    description = "Self-contained ES module folder (decode + embed) for the admin page and the export Web Worker."
    dependsOn("jsProductionLibraryCompileSync")
    from(layout.buildDirectory.dir("compileSync/js/main/productionLibrary/kotlin")) {
        include("*.mjs")
    }
    from("src/jsModule") { include("xps-watermark.mjs") }
    into(layout.buildDirectory.dir("admin-decoder"))
}

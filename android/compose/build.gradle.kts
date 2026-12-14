// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// QuietmarkEditor, the editor view as a Jetpack Compose function. It
// publishes as io.github.maxmb15:quietmark-compose, apart from the view, so an
// app that doesn't use Compose doesn't pull Compose in.

import com.vanniktech.maven.publish.AndroidSingleVariantLibrary
import com.vanniktech.maven.publish.JavadocJar
import com.vanniktech.maven.publish.SourcesJar

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.plugin.compose")
    id("com.vanniktech.maven.publish")
}

val generated: File = rootProject.layout.projectDirectory.dir("generated").asFile

android {
    namespace = "dev.quietmark.compose"
    compileSdk = 36

    defaultConfig {
        minSdk = 24
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
    }

    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all { test ->
                // JNA loads the core built for this machine.
                test.systemProperty("jna.library.path", generated.resolve("host").path)
                test.inputs.dir(generated.resolve("host"))
                test.maxHeapSize = "1g"
            }
        }
    }
}

dependencies {
    // The editor's types, such as Options and QuietmarkTheme, are part of
    // this API.
    api(project(":"))
    // The BOM sets the versions of the Compose libraries. As a platform,
    // it travels to the app as constraints, which a newer Compose there
    // still wins over. This is the newest whose Compose, 1.11, builds with
    // compileSdk 36; from 2026.08.00 on, Compose asks apps for 37.
    val compose = platform("androidx.compose:compose-bom:2026.06.01")
    api(compose)
    api("androidx.compose.ui:ui")

    testImplementation(compose)
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("androidx.compose.ui:ui-test-manifest")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.18.1")
    // The jar carries JNA's library for desktop systems, which the tests
    // run on.
    testImplementation("net.java.dev.jna:jna:5.19.1")
}

mavenPublishing {
    configure(AndroidSingleVariantLibrary(JavadocJar.Empty(), SourcesJar.Sources(), "release"))
    pom {
        name.set("Quietmark for Jetpack Compose")
        description.set(
            "QuietmarkEditor: Quietmark's Markdown editor for Android, with live preview, " +
                "as a Jetpack Compose function.",
        )
    }
    // Maven Central takes only signed files. Without a key, as for
    // publishToMavenLocal, nothing is signed.
    if (providers.gradleProperty("signingInMemoryKey").isPresent) signAllPublications()
}

// The POM and the module file name the Compose versions the BOM chose,
// for tools that don't read a BOM.
publishing.publications.withType<MavenPublication>().configureEach {
    versionMapping {
        usage("java-api") { fromResolutionOf("releaseCompileClasspath") }
        usage("java-runtime") { fromResolutionOf("releaseRuntimeClasspath") }
    }
}

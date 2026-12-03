// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The Android library: QuietmarkEditText and the model under it, the
// Kotlin bindings, and libquietmark_ffi.so for each ABI. `build.sh` makes
// the bindings and the libraries into generated/ before Gradle runs.

plugins {
    id("com.android.library") version "9.5.3"
}

val generated: File = layout.projectDirectory.dir("generated").asFile

if (!generated.resolve("kotlin").isDirectory) {
    throw GradleException("No bindings in ${generated.path}. Run android/build.sh first.")
}

android {
    namespace = "dev.quietmark"
    compileSdk = 36

    defaultConfig {
        minSdk = 24
        consumerProguardFiles("consumer-rules.pro")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets {
        getByName("main") {
            kotlin.directories.add(generated.resolve("kotlin").path)
            jniLibs.directories.add(generated.resolve("jniLibs").path)
        }
    }

    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all { test ->
                // JNA loads the build for this machine.
                test.systemProperty("jna.library.path", generated.resolve("host").path)
                test.inputs.dir(generated.resolve("host"))
                test.systemProperty("quietmark.corpus", rootDir.resolve("../corpus").path)
                // TypingTiming runs only with -Pquietmark.timing=<label>.
                test.systemProperty(
                    "quietmark.timing",
                    providers.gradleProperty("quietmark.timing").getOrElse(""),
                )
                test.maxHeapSize = "1g"
            }
        }
    }
}

dependencies {
    // The AAR carries JNA's own library for each ABI.
    implementation("net.java.dev.jna:jna:5.19.1@aar")
    implementation("androidx.annotation:annotation:1.9.1")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.18.1")
    // The jar carries JNA's library for desktop systems, which the tests
    // run on.
    testImplementation("net.java.dev.jna:jna:5.19.1")
}

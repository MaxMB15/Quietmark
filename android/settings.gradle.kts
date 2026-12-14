// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

// The artifact's name, so an app's included build of this folder stands
// in for io.github.maxmb15:quietmark-android.
rootProject.name = "quietmark-android"

// The Jetpack Compose wrapper, a second artifact, so an app that doesn't
// use Compose doesn't pull it in.
include(":quietmark-compose")
project(":quietmark-compose").projectDir = file("compose")

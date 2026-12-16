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

rootProject.name = "notes"
include(":app")

// The checkout, in place of the libraries on Maven Central. An app of its
// own leaves this line out.
includeBuild("../../android")

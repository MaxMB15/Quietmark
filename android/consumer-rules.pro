# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Max Boksem
#
# The bindings reach Rust through JNA, which finds classes, fields and
# methods by name at run time.
-keep class com.sun.jna.** { *; }
-keep class * implements com.sun.jna.** { *; }
-keep class dev.quietmark.ffi.** { *; }
-dontwarn java.awt.**

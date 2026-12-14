// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.compose

import org.junit.runners.model.FrameworkMethod
import org.robolectric.RobolectricTestRunner
import org.robolectric.internal.bytecode.InstrumentationConfiguration

/**
 * Robolectric, with the bindings and JNA left as they are, as the view's
 * own tests run it: its sandbox would turn their native methods into
 * stubs. Kotlin's own classes stay outside too, so values the bindings
 * hand back are the sandbox's types.
 */
class QuietmarkTestRunner(testClass: Class<*>) : RobolectricTestRunner(testClass) {
    override fun createClassLoaderConfig(method: FrameworkMethod): InstrumentationConfiguration =
        InstrumentationConfiguration.Builder(super.createClassLoaderConfig(method))
            .doNotAcquirePackage("com.sun.jna")
            .doNotAcquirePackage("dev.quietmark.ffi")
            .doNotAcquirePackage("kotlin.")
            .build()
}

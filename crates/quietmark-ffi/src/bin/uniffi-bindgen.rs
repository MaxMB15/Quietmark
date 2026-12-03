// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

//! The binding generator at the same UniFFI version as the library, so the
//! generated Swift and Kotlin always match the scaffolding it calls.

fn main() {
    uniffi::uniffi_bindgen_main()
}

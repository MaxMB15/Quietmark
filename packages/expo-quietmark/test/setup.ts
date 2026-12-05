// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Tells React the tests wrap their updates in act.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

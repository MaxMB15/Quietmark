// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The Expo module writes its own copy of the shapes a directive's drawing
// reads, since it doesn't depend on the web packages. The type check fails
// here when the two copies drift apart.

import type {
  Attributes as ExpoAttributes,
  DirectiveContext as ExpoContext,
  DirectiveData as ExpoData,
  DirectivePress as ExpoPress,
  Form as ExpoForm,
  Labelled as ExpoLabelled,
  Range as ExpoRange,
} from "../../expo-quietmark/src/data.js";
import type { Attributes, Form, Labelled, Range } from "quietmark";
import type { DirectiveContext, DirectiveData, DirectivePress } from "../src/directives.js";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

export type Shapes = [
  Expect<Equal<ExpoRange, Range>>,
  Expect<Equal<ExpoForm, Form>>,
  Expect<Equal<ExpoAttributes, Attributes>>,
  Expect<Equal<ExpoLabelled, Labelled>>,
  Expect<Equal<ExpoData, DirectiveData>>,
  Expect<Equal<ExpoContext, DirectiveContext>>,
  Expect<Equal<ExpoPress, DirectivePress>>,
];

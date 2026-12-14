// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

const path = require("node:path");

const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const moduleRoot = path.resolve(projectRoot, "..");
const moduleSource = path.join(moduleRoot, "src") + path.sep;

const config = getDefaultConfig(projectRoot);

// The module links from the folder above, so Metro watches it too.
config.watchFolders = [moduleRoot];

// The module's source has no node_modules of its own. The packages it
// imports, such as React Native, resolve from the example as they would for
// an installed copy, so the app and the module share one React.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const fromModule = context.originModulePath.startsWith(moduleSource) && !moduleName.startsWith(".");
  return context.resolveRequest(
    fromModule ? { ...context, originModulePath: path.join(projectRoot, "index.ts") } : context,
    moduleName,
    platform,
  );
};

module.exports = config;

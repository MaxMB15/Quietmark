# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Max Boksem

require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

# The pod builds from ios/Vendor, which the package's vendor script fills:
# the Rust core as a framework, its Swift bindings and the editor's Swift
# sources. A published package carries it; a checkout has to make it.
vendor = File.join(__dir__, 'Vendor')
unless File.directory?(File.join(vendor, 'QuietmarkFFI.xcframework')) && File.directory?(File.join(vendor, 'Sources'))
  raise "@quietmark/react-native: #{vendor} is missing. Run `pnpm vendor` in the @quietmark/react-native package to build the core and copy the editor's sources."
end

Pod::Spec.new do |s|
  s.name           = 'ExpoQuietmark'
  s.version        = package['version']
  s.summary        = package['description']
  s.description    = package['description']
  s.license        = package['license']
  s.author         = package['author']
  s.homepage       = package['homepage']
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  # npm's form of the address starts with git+, which git doesn't take.
  s.source         = { git: package['repository']['url'].delete_prefix('git+') }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # The Rust core is a dynamic framework so its copy of the Rust standard
  # library stays inside it, apart from any other Rust library the app
  # links.
  s.vendored_frameworks = 'Vendor/QuietmarkFFI.xcframework'
  # The module and the editor compile as one Swift module.
  s.source_files = '*.swift', 'Vendor/Sources/**/*.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end

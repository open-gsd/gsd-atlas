---
type: Environment Profile
title: Environment profile
status: stable
generated:
  by: gsd-atlas/0.1.0-alpha.0
  at: 2026-12-25T20:24:38.837Z
verified:
  - by: human:open-gsd-team
    at: 2026-12-25T20:24:38.837Z
x-atlas-profile:
  platforms:
    - node
  deployment-targets:
    node: 24.16.0
  node-line: null
  language-levels:
    typescript:
      declared: 6.0.3
      installed: 6.0.3
      target: es2023
      lib: null
  types-node:
    declared: 24.19.5
    installed: 24.19.5
  rule-packs: []
  evidence:
    - field: node_floor
      file: package.json
      key: engines.node
      raw: ">=24.16.0"
      file-sha256: 6e9e6d3e4ccba87d4c978828eabb1e84a2cd862409943d454be89f97b63f92ef
    - field: typescript
      file: node_modules/typescript/package.json
      key: version
      raw: 6.0.3
      file-sha256: 9332e97c30d3e53ed54910b89207ed657fb444066484df6e5b6965bf130865e9
    - field: typescript
      file: package.json
      key: dependencies.typescript
      raw: 6.0.3
      file-sha256: 6e9e6d3e4ccba87d4c978828eabb1e84a2cd862409943d454be89f97b63f92ef
    - field: types_node
      file: node_modules/@types/node/package.json
      key: version
      raw: 24.19.5
      file-sha256: b56cd7fe601a1ade2a0aaea24d1816cd232fe0c646f30185515b287fa088b055
    - field: types_node
      file: package.json
      key: devDependencies.@types/node
      raw: 24.19.5
      file-sha256: 6e9e6d3e4ccba87d4c978828eabb1e84a2cd862409943d454be89f97b63f92ef
    - field: ts_target
      file: tsconfig.json
      key: compilerOptions.target
      raw: es2023
      file-sha256: 7b359b35df81805c7163f26fbe5b4bb7ff70e64aaf9b91def07ec48bf053c7f2
      chain:
        - tsconfig.json
x-atlas-confirmation:
  inputs-sha256: 671c49e92f79ee5e6a47f109beb60e7a139621543bd312d6a11d1a744c6f9af1
  content-sha256: a130bdeb4d804784b2cfaae098c08e69b0e4b9c9ffa416308a15a7ffdb801dfe
---

This is the environment profile for this repository. A person confirmed it. Atlas only recommends until a person confirms this concept.

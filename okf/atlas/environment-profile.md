---
type: Environment Profile
title: Environment profile
status: stable
generated:
  by: gsd-atlas/0.1.0-alpha.1
  at: 2026-12-30T14:00:07.035Z
verified:
  - by: human:open-gsd-team
    at: 2026-12-25T20:24:38.837Z
  - by: human:open-gsd-team
    at: 2026-12-30T14:00:07.035Z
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
      file-sha256: 82c793791cd00fc6e77c87d5bb6b538b057c10a9fe045d02c6982bddc229879a
    - field: typescript
      file: node_modules/typescript/package.json
      key: version
      raw: 6.0.3
      file-sha256: 9332e97c30d3e53ed54910b89207ed657fb444066484df6e5b6965bf130865e9
    - field: typescript
      file: package.json
      key: dependencies.typescript
      raw: 6.0.3
      file-sha256: 82c793791cd00fc6e77c87d5bb6b538b057c10a9fe045d02c6982bddc229879a
    - field: types_node
      file: node_modules/@types/node/package.json
      key: version
      raw: 24.19.5
      file-sha256: b56cd7fe601a1ade2a0aaea24d1816cd232fe0c646f30185515b287fa088b055
    - field: types_node
      file: package.json
      key: devDependencies.@types/node
      raw: 24.19.5
      file-sha256: 82c793791cd00fc6e77c87d5bb6b538b057c10a9fe045d02c6982bddc229879a
    - field: ts_target
      file: tsconfig.json
      key: compilerOptions.target
      raw: es2023
      file-sha256: 7b359b35df81805c7163f26fbe5b4bb7ff70e64aaf9b91def07ec48bf053c7f2
      chain:
        - tsconfig.json
x-atlas-confirmation:
  inputs-sha256: fed268619fa8ff4ee6b9ba6b482fb2fcb1128ea6319a2e2e9bf7523162765778
  content-sha256: 141a618af5636e598cee4a9c42e996ed8b3a5cbe9aaf10d02045c23facd8c7c9
---

This is the environment profile for this repository. A person confirmed it. Atlas only recommends until a person confirms this concept.

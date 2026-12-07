# Mirror operations

## Identity projection

`mirror-identity.json` is validated at load against `mirror-identity.schema.json`. It projects core schemaVersion, executionMode SYNC, originIdentities and destinationIdentity names/roles, plus productIdentity name/stateDirectory. It is not an inputs.schema.json execution document. Domains, decisions, assets, migration, external and execution are outside mirror scope. Unused forms, domainIds and about are excluded. Bindings contain only mirror repository/operational values consumed by scripts. Shared name grammar and role definitions are checked against the core schema by the contract test; APP_CORE_SCHEMA supplies the actual app schema during vendor generation and drift checks.

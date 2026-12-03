# Spec Delta

## ADDED Requirements

### Requirement: Version

`patent-fetch --version` SHALL print the installed package version to stdout and exit 0.

#### Scenario: Version flag

- **WHEN** the user runs `patent-fetch --version`
- **THEN** the version from `package.json`, such as `0.0.1`, is printed to stdout and the exit code
  is 0

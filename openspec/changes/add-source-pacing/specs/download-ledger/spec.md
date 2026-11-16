# Spec Delta

## ADDED Requirements

### Requirement: Several attempts in flight in one run

A run MAY hold several attempts in flight at once, up to its source's concurrency, each for a
different file. Every record SHALL be appended as one whole line, never interleaved with another,
and each reservation SHALL be decided with every earlier record, including other attempts' in-flight
reservations, counted.

#### Scenario: Two attempts at once

- **WHEN** a run has downloads for two files in flight and both end
- **THEN** this host's file gains two `reserve` and two `outcome` lines, each valid JSON on its own
  line, and each outcome's `id` matches its file's reservation

#### Scenario: One file, one attempt

- **WHEN** a file already has an attempt in flight in this run
- **THEN** no second attempt for it is reserved or sent

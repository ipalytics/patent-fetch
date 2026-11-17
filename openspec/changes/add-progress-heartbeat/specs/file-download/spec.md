# Spec Delta

## MODIFIED Requirements

### Requirement: Download progress over time

While a download is in flight, the run SHALL report its bytes so far, percent of the listed size,
and speed. When stderr isn't a terminal, it SHALL print a line every 30 s per download in flight,
whether or not data arrived since the last, and none for a download that ends sooner. After 5 s
with no data, a line SHALL say how long it has had none in place of the speed.

#### Scenario: Long download to a log file

- **WHEN** stderr is a file and a download takes 70 s
- **THEN** stderr gains two progress lines for it, at about 30 s and 60 s, each with bytes, percent,
  and speed

#### Scenario: Short download

- **WHEN** stderr is a file and a download takes 10 s
- **THEN** stderr has its start and finish lines and no progress line between them

#### Scenario: Data stops

- **WHEN** stderr is a file, `--stall-timeout` is `2m`, and a download's data stops 20 s in
- **THEN** stderr gains lines at about 30 s and 60 s saying `no data for 10s` and `no data for 40s`,
  with the same bytes and percent

### Requirement: Live line on a terminal

When stderr is a terminal, download progress SHALL be one line rewritten in place, updated at most
4 times a second, instead of the 30 s lines. Any other line, on stdout or stderr, SHALL clear it
first and redraw it after, so no output is printed into it. It SHALL be cleared when no download is
in flight and before the summary. It SHALL keep updating with no data, showing how long a download
has had none after 5 s.

#### Scenario: Warning during a download

- **WHEN** a warning is printed while the live line is showing
- **THEN** the warning is on its own line, and the live line is redrawn below it

#### Scenario: Ctrl-C

- **WHEN** SIGINT arrives while the live line is showing
- **THEN** the "finishing" message is on its own line, not appended to the live line

#### Scenario: No data on a terminal

- **WHEN** stderr is a terminal and a download gets no data for 12 s
- **THEN** its part of the live line shows `no data for 12s` in place of a speed

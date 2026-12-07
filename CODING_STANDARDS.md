# Coding standards

House rules for this repository. Where a code review's generic smell list
(for example the Fowler smells in the `code-review` skill) disagrees with a
rule here, the rule here wins.

## Python pipeline (`pipeline/`)

- **Standard library only.** The pipeline runs the same locally and in CI with
  no `pip install`.
- **Plain dicts and tuples are the house style.** Indicator definitions, CSV
  rows, findings and status entries are dicts; small results are tuples. Don't
  introduce a class or dataclass just to give one of them a type: that is not
  "primitive obsession" here.
- **Tests sit next to the code they test**, as `pipeline/test_*.py`, and run
  with `python3 -m unittest discover -s pipeline -p "test_*.py"` (also part of
  `npm test`).

## Scope of a change

- **What the parent spec asks for is not speculative generality.** A field,
  option or severity that the ticket or its parent issue asks for, for a slice
  it plans, belongs in the change even before anything uses it. Example: the
  data check's `warning` severity (#34, parent #2), which the later staleness
  and jump checks will use.

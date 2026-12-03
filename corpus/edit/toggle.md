# Ticking a task

A click on a task's box, or the key a view gives it, ticks or unticks the
task on that line. Only the character in its box changes.

## Toggle ticks a task

```text
- [ ] milk‸
```

```keys
Toggle
```

```expect
- [x] milk‸
```

## Toggle unticks a task ticked with a capital X

```text
- [X] milk‸
```

```keys
Toggle
```

```expect
- [ ] milk‸
```

## Toggle works with the caret anywhere on the line

```text
- [ ] mi‸lk
```

```keys
Toggle
```

```expect
- [x] mi‸lk
```

## Toggle ticks a task with no words yet

```text
- [ ] ‸
```

```keys
Toggle
```

```expect
- [x] ‸
```

## Toggle ticks a numbered task

```text
1. [ ] one‸
```

```keys
Toggle
```

```expect
1. [x] one‸
```

## Toggle ticks a task in a quote

```text
> - [ ] quoted‸
```

```keys
Toggle
```

```expect
> - [x] quoted‸
```

## Toggle on a line with no task does nothing

```text
- milk‸
```

```keys
Toggle
```

```expect
- milk‸
```

## Toggle in a fence does nothing

````text
```
- [ ] x‸
```
````

```keys
Toggle
```

````expect
```
- [ ] x‸
```
````

## Toggle ticks a nested task

```text
- [ ] milk
  - [ ] oat‸
```

```keys
Toggle
```

```expect
- [ ] milk
  - [x] oat‸
```

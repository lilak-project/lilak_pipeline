# lilak_pipeline

The analysis pipeline services of the [LILAK Web Portal](https://github.com/lilak-project).

| folder | what |
|---|---|
| `jobboard/` | one record per job: status, tool, recipe, runs, server, who submitted it, fixed label, parameter sets, earlier jobs, output path. Its **flow board** tab (`src-lilak/flow/`) shows the analysis flow around one task: everything upstream, one path downstream; left click focuses (and re-centres on a task), right click / long press opens a task's details. It keeps evaluations, each person's start task / favourites / pinned flows and the project's shared pins in the same document. `npm run check` tests the drawing rules; `?demo=1` shows made-up tasks |
| `kubeboard/` | the jobs of a Kubernetes cluster, waiting, running and past, read only ([README](kubeboard/README.md)). For a server with a cluster: installed on its own, not with the bundle |
| `seed/` | each service's portal manifest |

Drawn with lilak_rack's frame (`racklist`, aliased as `../../lilak_rack/racklist`) and stored by
its `rackstore`, so the portal's stack needs `lilak_rack` beside this checkout. Parameter links
point at `lilak_log`'s `parameters`. Tags are their own set: `capabilities.tags`
is `"jobs"`.

A job's original record is the analysis server's job DB; `jobboard` is the portal's copy to read.

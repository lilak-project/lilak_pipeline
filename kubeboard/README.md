# kubeboard

The jobs given to a Kubernetes cluster, as a RACK list: one line a job. It comes up when it is given to the
cluster and is kept for 90 days after it ends. It only looks: nothing is
started, stopped or changed here.

| tab | what |
|---|---|
| jobs | every job, the newest first: its state, priority, when it was given and ended (`~`: should end), server, CPU, memory, output, who gave it, program, and why it waits or failed |
| servers | the room left on each (what it has, less what the pods on it ask for) and what is in use |

"ended in error" (amber) is a program that ran and gave an error code: what it made may still be good, its log says.
"failed" (red) could not start, was killed, or ran out of time.

A line opened (right click) shows the rest: disk read and written, files, command line and the log's end. The command
line and log are for whoever gave the job and for managers.

## What a job says about itself

Unmarked jobs are listed too; these fill the columns the cluster knows nothing of.

| on the Job | where | what |
|---|---|---|
| `lilak/from` | label (Job and pod template) | who sends it: `lilak-flow`, `nptool-runner`, `runboard`, `terminal` |
| `lilak/user` | annotation | the portal username. Believed only from `lilak-flow`, `nptool-runner` and `runboard`, whose backends write the signed-in name: from a terminal it is just text |
| `lilak/program` | annotation | `LILAK`, `NPTool` … |
| `lilak/file` | annotation | the parameter file; past runs of the same file tell how long it takes |
| `lilak/mode` | annotation | `init` or `run`: their times are not mixed |
| `lilak/input` | annotation | the input file; several, one a line |
| `lilak/output` | annotation | absolute path of the output, a file or a folder; several, one a line. Only what was written since the job began is counted |
| `lilak/expected-seconds` | annotation | how long it should take, if known |
| `lilak/job`, else the label `lilak/flow-run` | annotation | the run's id where it was sent from (jobrun, runboard, lilak_flow) |
| `priorityClassName` | pod template | `high`, `normal`, `low` (`k8s/priority.yaml`). It cannot be changed later. "high" is for managers: the sender checks that, the cluster does not |

When it should end comes from the first that says something: the progress in a LILAK log, `lilak/expected-seconds`,
the median of past runs of the same program and file.

## Setting it up

On the machine the portal runs on, by whoever has the cluster's `kubectl`:

```bash
kubectl apply -f k8s/read-only.yaml     # an account that may only look
kubectl apply -f k8s/priority.yaml      # high, normal, low; none pushes out a running job
k8s/connect.sh                          # ~/.kubeboard: address, token, certificates
```

Then `service.json` goes to `<PORTAL_DATA_ROOT>/kubeboard/` with `start.cmd` and `start.cwd` set to this folder's
place, the project `cluster` is made in the service's project list (nothing starts before it is there), and a manager approves two outside paths for it: `~/.kubeboard`, and `/data` (added by hand: it is not in
the home folder; without it only the output sizes are missing).

| variable | default | |
|---|---|---|
| `KUBEBOARD_CONF` | `~/.kubeboard` | what `connect.sh` made |
| `KUBEBOARD_OUTPUT_ROOTS` | `/data` | where output sizes may be looked at, `:` between them |

One project is one cluster (`cluster`). It must keep running (`autostart`): what happens while it is off is seen
only if the cluster still has the job when it is back.

CPU, memory and disk come from the kubelets (`nodes/stats`, `nodes/metrics`), so no metrics-server is needed.
Their certificates last a year; when one is renewed the servers tab says so, and `connect.sh` is run again.

```bash
npm install && npm run build
python -W ignore backend/test_kubeboard.py      # the portal's python; a made-up cluster, nothing outside is touched
```

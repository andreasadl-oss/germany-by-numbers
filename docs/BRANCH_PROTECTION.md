# Protecting `main`

`main` is protected by a repository ruleset, so every change reaches it through a
pull request that passed the check, while the weekly data refresh can still push
its data commit straight to `main`. The ruleset and the deploy key are settings
of the repository on GitHub, not files in it: this page says where they are and
what they must be. The key itself never goes into the repository.

## The ruleset

**Settings → Rules → Rulesets**, the ruleset named
**Require status checks to pass + PR**:

| Setting | Value |
|---|---|
| Enforcement status | Active |
| Target branches | *Include default branch* (`main`) |
| Restrict deletions | on: the branch can't be deleted |
| Block force pushes | on |
| Require a pull request before merging | on, with **0** required approvals |
| Require status checks to pass | on, with the status check **`check`** from the source **GitHub Actions**; *Require branches to be up to date before merging* off |
| Bypass list | **Deploy keys**, mode *Always allow* |

The status check `check` is the job `check` in `.github/workflows/pr.yml`. The
ruleset finds it by that name, so don't rename the job or move it to another
workflow: every pull request would then wait for a check that never comes. The
same workflow's job `screenshots` is not a required check, as a pull request may
change how a page looks on purpose.

## How the data refresh still pushes

The refresh (`.github/workflows/site.yml`) commits the new data and pushes it to
`main` itself, without a pull request. It checks out the repository with the
deploy key in the repository secret `DATA_BOT_DEPLOY_KEY`, so its push comes
from a deploy key, which the ruleset lets bypass it. Without the secret, the
default token is used and the ruleset rejects the push.

The deploy key:

- **Settings → Deploy keys**: the public key, with **Allow write access** on. It
  must be the **only** deploy key with write access, as every deploy key with
  write access can push to `main` past the ruleset.
- **Settings → Secrets and variables → Actions → Repository secrets**: the
  private key, as `DATA_BOT_DEPLOY_KEY`. Secrets are not given to workflows run
  from pull requests opened from forks.

To replace the key, make a new key pair (`ssh-keygen -t ed25519 -N "" -f
data-bot`), add the public key as a deploy key with write access, store the
private key as `DATA_BOT_DEPLOY_KEY`, delete the old deploy key, and delete both
key files from your computer.

# `CiWorkflowPolicy.java`

Source: [`src/test/java/bd/mediwish/build/CiWorkflowPolicy.java`](../../../../../../../src/test/java/bd/mediwish/build/CiWorkflowPolicy.java)

## Purpose

Test-only policy for Ticket 55's accepted GitHub Actions contract. `Inputs` holds parsed workflow and composite-action maps plus the Maven POM, wrapper properties, frontend Dockerfile and Node engine constraint. `violations(Rule, Inputs)` returns bounded rule descriptions; it never executes a workflow, connects to a database or writes a file.

## Rules and boundaries

The fourteen pipeline rules cover triggers, read permissions (including rejection of job-level scalar write-all), pinned actions, Ubuntu runners, identical digest-pinned PostgreSQL images, required jobs and the exact pull-request migration condition, failure propagation, safe cache/artifact paths, retention, checkout credentials, disposable credential literals, fixed dependency versions, wrapper checksum and aligned Node versions. Five operational/security rules check each exported generated value masked before any reference or export, job timeouts, secret references, event-field script injection and local database hosts. Broken-input tests demonstrate each rule's rejection.

Both workflow steps and composite-action steps are checked. Maven property versions are resolved before inspection; the project's own snapshot version is allowed. Effective Bash shells supply pipeline failure propagation. The PR base SHA is the accepted exception to event interpolation. Diagnostics permit report paths and the packaged jar; dependency caches exclude build outputs and private browser captures. XML parsing disables external resources.

SnakeYAML's YAML 1.1 interpretation of the unquoted `on` key is handled explicitly. These checks validate the accepted policy, not all GitHub expressions, runner behavior or Actions syntax. Only a real GitHub Actions run verifies execution; actionlint remains deferred.

Exact PostgreSQL client package pins require the official historical PGDG archive distribution, which retains older versions after the live repository advances. The workflow keeps its accepted client/libpq versions and signing-key verification.

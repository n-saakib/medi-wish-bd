# `DeploymentEnvironmentTest.java`

Source: [`src/test/java/bd/mediwish/environment/DeploymentEnvironmentTest.java`](../../../../../../../src/test/java/bd/mediwish/environment/DeploymentEnvironmentTest.java)

Ticket 54 U-54-01 (`regression`, surefire). [`DeploymentEnvironment.parse`](../../../../../main/java/bd/mediwish/environment/DeploymentEnvironment.java.md) accepts exactly `production` and `testing` and `value()` returns them; `null`, `""`, `" testing"`, `"testing "`, `Testing`, `TESTING`, `prod`, `staging` and `testing' OR '1'='1` are refused with `RULE`, whose text is pinned literally here once and contains no input.

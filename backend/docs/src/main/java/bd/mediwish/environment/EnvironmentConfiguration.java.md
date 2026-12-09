# `EnvironmentConfiguration.java`

Source: [`src/main/java/bd/mediwish/environment/EnvironmentConfiguration.java`](../../../../../../../src/main/java/bd/mediwish/environment/EnvironmentConfiguration.java)

Ticket 54 identity check for every application type (web start and the first-Admin command). A static `BeanFactoryPostProcessor` runs after every context initializer (so test property sources are seen) and before any singleton, so a refused start opens no database connection and writes nothing:

1. Parses `app.environment` with [`DeploymentEnvironment.parse`](DeploymentEnvironment.java.md) (`DeploymentEnvironment.RULE` on a missing, blank or unknown value).
2. Refuses with `LIQUIBASE_RULE` (`the database claim requires Liquibase on the application datasource`) unless the bean factory holds exactly one `SpringLiquibase` definition (counted with `getBeanNamesForType(SpringLiquibase.class, true, false)`, which creates nothing) and none of `spring.liquibase.url`, `user` or `password` is bound, whatever its value (an empty value included). The check asks `Binder.get(environment).bind(name, String.class).isBound()`, so Boot's relaxed binding is applied and a non-canonical spelling such as `spring.liquibase.URL` in a system property or properties file is refused like the canonical key. This catches `spring.liquibase.enabled=false`, an excluded `LiquibaseAutoConfiguration` and a Liquibase connection other than the application datasource, each of which would start without the claim or claim a different database. `spring.liquibase.default-schema` and `liquibase-schema` stay allowed; the claim checks the default schema itself.
3. Registers the `DeploymentEnvironment` singleton `deploymentEnvironment`.

It also declares the static [`DatabaseEnvironmentClaim`](DatabaseEnvironmentClaim.java.md) bean post-processor. Spring profiles stay orthogonal: `local` and `test` decide local adapters, not the identity. Unit test: [`EnvironmentConfigurationTest`](../../../../../test/java/bd/mediwish/environment/EnvironmentConfigurationTest.java.md); startup rows in [`ConfigurationIT`](../../../../../test/java/bd/mediwish/health/ConfigurationIT.java.md).

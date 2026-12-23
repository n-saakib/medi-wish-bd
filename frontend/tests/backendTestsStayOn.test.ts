import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// CiWorkflowPolicyTest runs inside Maven, so it cannot report a setting that stops Maven from running it. This does.
const repository = fileURLToPath(new URL('../..', import.meta.url));
const read = (path: string) => readFileSync(join(repository, path), 'utf8').replaceAll('\r\n', '\n');

const pomSwitches = /<skip|skipTests|skipITs|maven\.test\.skip|testFailureIgnore|maven\.test\.failure\.ignore|rerunFailingTestsCount|excludedGroups|excludesFile|includesFile|<(?:excludes?|includes?|groups|test|it\.test|testExcludes?|testIncludes?)>/g;
const jobSwitches = /^ {4}(?:defaults:|continue-on-error:|if: (?!github\.event_name == 'pull_request'$)).*/gm;
// A skipped backend job skips the policy test too, so that job may not have any `if` or `needs`.
const backendJob = /^ {2}backend:\n(?:(?! {2}[^ #]).*\n)*/m;
const backendGates = /^ {4}(?:if|needs):.*/gm;
const firstTestStep = `      - name: Unit and integration tests
        working-directory: backend
        run: ./mvnw -B -ntp verify
      - `;

it('keeps the backend tests switched on', () => {
  expect(read('backend/pom.xml').match(pomSwitches), 'pom.xml skips, ignores or deselects tests').toBeNull();
  expect(readdirSync(join(repository, 'backend/.mvn')), 'backend/.mvn holds more than the wrapper').toEqual(['wrapper']);
  const workflow = read('.github/workflows/ci.yml');
  const options = (workflow + read('.github/actions/test-db/action.yml')).match(/MAVEN_|_JAVA_OPTIONS|JAVA_TOOL_OPTIONS/g);
  expect(options, 'Maven or Java options in CI').toBeNull();
  expect(workflow.match(jobSwitches), 'a job is switched off').toBeNull();
  expect(workflow.match(backendJob)?.[0].match(backendGates), 'the backend job is gated or missing').toBeNull();
  expect(workflow, 'the first backend test step changed').toContain(firstTestStep);
});

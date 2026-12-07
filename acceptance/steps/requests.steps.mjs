// acceptance/README.md "Raw requests".
import { When } from '@cucumber/cucumber';

const METHOD = '(GET|POST|PUT|DELETE|PATCH)';
const PATH = '(\\/\\S*)';

/** A POST carries an empty JSON object; other methods carry no body. */
function bodyFor(method) {
  return method === 'POST' ? {} : undefined;
}

// `an anonymous caller sends GET /health`: no Authorization header.
When(new RegExp(`^an anonymous caller sends ${METHOD} ${PATH}$`), async function (method, path) {
  await this.call(method, path, { body: bodyFor(method) });
});

// `a caller with token "forged" sends GET /inverters/A1`: that bearer token.
When(new RegExp(`^a caller with token "([^"]*)" sends ${METHOD} ${PATH}$`), async function (token, method, path) {
  await this.call(method, path, { token, body: bodyFor(method) });
});

// `Tenant B requests the details of A1`: GET /inverters/A1, /latest or /history.
When(/^(Tenant [AB]) requests the (details|latest|history) of (\S+)$/, async function (tenant, view, asset) {
  this.last = await this.view(asset, view, tenant);
});

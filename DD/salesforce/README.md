# Visualforce lead list

The `force-app` source contains the `LeadList` Visualforce page and its Apex controller and tests (API version 60.0). Open this folder as a Salesforce DX project and deploy it using your normal deployment process. Grant the intended users access to the page and Apex class, plus Lead read access and field access for Name, Status, Created Date and Owner. Record sharing and restriction rules still apply. The list loads 50 records at a time.

View and Edit use Salesforce standard record navigation; the destination must be available to the user in the Salesforce or Experience Cloud site. Delete runs in user mode and requires object and record delete access. Actions are defined in the `actions` array in the page.

For an Experience Cloud guest, enable access to the page and Apex class and configure narrowly scoped guest sharing and the necessary object and field permissions. Guest sharing exposes records publicly and grants read-only access; standard guest users cannot use Edit or Delete merely through sharing rules. Confirm that the site's standard record-detail route is published and accessible before enabling View. Do not expose sensitive leads to guest users.

Run `sf apex run test --class-names LeadListControllerTest --code-coverage --result-format human --wait 10` in the target org to verify its coverage. Org-specific Lead validation rules, automation and permissions may require test data adjustments.

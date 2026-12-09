@IsTest
private class LeadListControllerTest {
    @IsTest
    static void listsAndDeletesAccessibleLeads() {
        Test.setCurrentPage(Page.LeadList);
        List<Lead> leads = new List<Lead>();
        for (Integer i = 0; i < 51; i++) {
            leads.add(new Lead(LastName = 'List test ' + i, Company = 'Test company'));
        }
        insert leads;

        Test.startTest();
        LeadListController.LeadPage first = LeadListController.getLeads(null, null);
        System.assertEquals(50, first.rows.size());
        System.assertEquals(true, first.hasMore);
        System.assertNotEquals(null, first.rows[0].name);
        System.assertNotEquals(null, first.rows[0].status);
        System.assertNotEquals(null, first.rows[0].ownerName);
        System.assertNotEquals(null, first.rows[0].viewUrl);
        System.assertEquals(true, first.canDelete);
        System.assertEquals(true, first.canEdit);
        System.assertNotEquals(null, first.rows[0].editUrl);

        LeadListController.LeadRow last = first.rows[first.rows.size() - 1];
        LeadListController.LeadPage second = LeadListController.getLeads(last.createdMillis, last.id);
        System.assertEquals(1, second.rows.size());
        System.assertEquals(false, second.hasMore);
        System.assertNotEquals(last.id, second.rows[0].id);
        Id deletedId = second.rows[0].id;
        LeadListController.deleteLead(deletedId);
        Test.stopTest();
        System.assertEquals(0, [SELECT COUNT() FROM Lead WHERE Id = :deletedId]);
    }

    @IsTest
    static void rejectsInvalidInputsAndMissingRecords() {
        Lead lead = new Lead(LastName = 'Deleted', Company = 'Test company');
        insert lead;
        delete lead;

        try {
            LeadListController.getLeads(1, null);
            System.assert(false, 'Expected invalid cursor error');
        } catch (LeadListController.ListError ex) {
            System.assertEquals('Invalid page cursor.', ex.getMessage());
        }
        try {
            LeadListController.getLeads(1, UserInfo.getUserId());
            System.assert(false, 'Expected invalid cursor error');
        } catch (LeadListController.ListError ex) {
            System.assertEquals('Invalid page cursor.', ex.getMessage());
        }
        try {
            LeadListController.deleteLead(null);
            System.assert(false, 'Expected invalid lead error');
        } catch (LeadListController.ListError ex) {
            System.assertEquals('Invalid lead.', ex.getMessage());
        }
        try {
            LeadListController.deleteLead(lead.Id);
            System.assert(false, 'Expected inaccessible lead error');
        } catch (LeadListController.ListError ex) {
            System.assertEquals('Lead not found or not accessible.', ex.getMessage());
        }
    }
}

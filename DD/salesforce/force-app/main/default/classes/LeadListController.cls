public with sharing class LeadListController {
    private static final Integer PAGE_SIZE = 50;

    public class ListError extends Exception {}

    public class LeadRow {
        public Id id { get; set; }
        public String name { get; set; }
        public String status { get; set; }
        public Long createdMillis { get; set; }
        public String ownerName { get; set; }
        public String viewUrl { get; set; }
        public String editUrl { get; set; }
    }

    public class LeadPage {
        public List<LeadRow> rows { get; set; }
        public Boolean hasMore { get; set; }
        public Boolean canEdit { get; set; }
        public Boolean canDelete { get; set; }
    }

    @RemoteAction
    public static LeadPage getLeads(Long beforeMillis, Id beforeId) {
        if ((beforeMillis == null) != (beforeId == null) ||
            (beforeId != null && beforeId.getSObjectType() != Lead.SObjectType)) {
            throw new ListError('Invalid page cursor.');
        }

        List<Lead> records;
        try {
            Integer limitSize = PAGE_SIZE + 1;
            if (beforeMillis == null) {
                records = [
                    SELECT Id, Name, Status, CreatedDate, Owner.Name
                    FROM Lead WITH USER_MODE
                    ORDER BY CreatedDate DESC, Id DESC LIMIT :limitSize
                ];
            } else {
                Datetime beforeDate = Datetime.newInstance(beforeMillis);
                records = [
                    SELECT Id, Name, Status, CreatedDate, Owner.Name
                    FROM Lead
                    WHERE CreatedDate < :beforeDate
                        OR (CreatedDate = :beforeDate AND Id < :beforeId)
                    WITH USER_MODE
                    ORDER BY CreatedDate DESC, Id DESC LIMIT :limitSize
                ];
            }
        } catch (QueryException ex) {
            throw new ListError('Unable to read leads. Check object and field access.');
        }

        List<Lead> readable = (List<Lead>) Security.stripInaccessible(
            AccessType.READABLE, records
        ).getRecords();
        LeadPage result = new LeadPage();
        result.hasMore = readable.size() > PAGE_SIZE;
        result.canEdit = Lead.SObjectType.getDescribe().isUpdateable();
        result.canDelete = Lead.SObjectType.getDescribe().isDeletable();
        result.rows = new List<LeadRow>();
        for (Integer i = 0; i < Math.min(readable.size(), PAGE_SIZE); i++) {
            Lead record = readable[i];
            LeadRow row = new LeadRow();
            row.id = record.Id;
            row.name = record.Name;
            row.status = record.Status;
            row.createdMillis = record.CreatedDate.getTime();
            row.ownerName = record.Owner.Name;
            ApexPages.StandardController standardController = new ApexPages.StandardController(record);
            row.viewUrl = standardController.view().getUrl();
            if (result.canEdit) row.editUrl = standardController.edit().getUrl();
            result.rows.add(row);
        }
        return result;
    }

    @RemoteAction
    public static Boolean deleteLead(Id recordId) {
        if (recordId == null || recordId.getSObjectType() != Lead.SObjectType) {
            throw new ListError('Invalid lead.');
        }
        if (!Lead.SObjectType.getDescribe().isDeletable()) {
            throw new ListError('You do not have permission to delete leads.');
        }

        List<Lead> records;
        try {
            records = [SELECT Id FROM Lead WHERE Id = :recordId WITH USER_MODE LIMIT 1];
        } catch (QueryException ex) {
            throw new ListError('Unable to access this lead.');
        }
        if (records.isEmpty()) throw new ListError('Lead not found or not accessible.');

        List<Database.DeleteResult> results = Database.delete(records, false, AccessLevel.USER_MODE);
        if (!results[0].isSuccess()) {
            throw new ListError('Unable to delete this lead. Check your access and try again.');
        }
        return true;
    }
}

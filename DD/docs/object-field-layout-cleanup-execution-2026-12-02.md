# Duplicate-Field Layout Cleanup Execution

**Completed:** 2 December 2026  
**Scope:** 16 Admin-visible objects and their active layouts. Company remains excluded because the current account cannot view it.

## Outcome

- Removed 249 redundant field placements in this cleanup pass across 8 active layouts. This resolved 206 duplicate-label group instances, counting a group again when it appeared in another layout.
- Six additional candidate placements had been removed earlier in the same cleanup task.
- A fresh readback verified that **no duplicate displayed labels remain within the active layouts** for the visible objects.
- A later definition cleanup deleted 247 duplicate field definitions. A fresh live scan found 1,311 definitions across 16 objects, with 5 duplicate-label groups remaining and 0 case-insensitive field-name collisions.
- Four Lead duplicate definitions (`secondaryPhone`, `propertyType`, `createdAt`, and `ownerName`) were removed. Lead report-catalog aliases no longer reappear when an existing field has the same label.
- The 5 remaining duplicate-label groups contain system/standard fields protected by the delete API. They were left unchanged:
  - Lead: `updated_at` / `sf_Last_Modified_Date__c` (Last Modified Date)
  - Lead: `leadSubSource` / `sf_Lead_Sub_Source__c` (Lead Sub Source)
  - RRQueue: `type` / `category` (Type)
  - RRQueueMember: `lastAssignedAt` / `lastAssignedTime` (Last Assigned Time)
  - SiteVisit: `sf_Awaited_SiteVisit__c` / `sf_Awaited_SiteVisit1__c` (Awaited SiteVisit)

## Selection rule

One field was retained per repeated displayed label in each affected active layout. Selection favored active/visible fields, CRM-native fields over sf_-prefixed alternatives when equivalent, standard/system metadata, label-name similarity, and field-type fit. Where numbered or role-specific variants shared a label, the field most consistent with the displayed label was retained. The field values and automation/report references were not compared; layout removals are reversible.

## Updated layouts

| Object | Layout | Duplicate-label instances resolved | Placements removed |
|---|---|---:|---:|
| Booking | Default Layout | 176 | 218 |
| Lead | Default Layout | 22 | 23 |
| RRQueue | Default Layout | 1 | 1 |
| RRQueueMember | Default Layout | 1 | 1 |
| SiteVisit | Default Layout | 2 | 2 |
| SiteVisit | test | 1 | 1 |
| Unit | Default Layout | 2 | 2 |
| Unit | test | 1 | 1 |
| **Total** | **8 layouts** | **206** | **249** |

## Per-group keep/hide record

“Hidden API field(s)” were removed from that layout only. “Repeated placement of the kept field” means the same field had been placed more than once in the layout; one placement remains.

| Object | Layout | Duplicate label | Kept field | Hidden API field(s) / duplicate placement | Placements removed |
|---|---|---|---|---|---:|
| Booking | Default Layout | Booking ID | `Name` | `bookingNumber` | 1 |
| Booking | Default Layout | Booking Day | `bookingDay` | `Booking_Day__c` | 1 |
| Booking | Default Layout | Approval Status | `approvalStatus` | `Approval_status__c` | 1 |
| Booking | Default Layout | Lead Category | `leadCategory` | `Lead_Category__c` | 1 |
| Booking | Default Layout | Sanction Date | `sanctionDate` | `Sanction_Date__c` | 1 |
| Booking | Default Layout | Bank Status | `bankStatus` | `Bank_Status__c` | 1 |
| Booking | Default Layout | NOC Stage | `nocStage` | `NOC_Stage__c` | 1 |
| Booking | Default Layout | Booking Date | `bookingDate` | `Booking_Date__c` | 1 |
| Booking | Default Layout | Project | `project` | `Project__c` | 1 |
| Booking | Default Layout | Final NOC Approval Status | `finalNocApprovalStatus` | `Final_NOC_Approval_Status__c` | 1 |
| Booking | Default Layout | Plot Sq.ft | `plotSqFt` | `Plot_Sq_ft__c` | 1 |
| Booking | Default Layout | Site Visit Completed Date | `siteVisitCompletedDate` | `Site_Visit_Completed_Date__c` | 1 |
| Booking | Default Layout | Pushed to CRM Date | `pushedToCrmDate` | `Pushed_to_CRM_Date__c` | 1 |
| Booking | Default Layout | Is Swapped | `isSwapped` | `Is_Swapped__c` | 1 |
| Booking | Default Layout | Push To CRM Aging | `pushToCrmAging` | `Push_To_CRM_Aging__c` | 1 |
| Booking | Default Layout | Second Owner Push To CRM Date | `secondOwnerPushToCrmDate` | `Second_Owner_Push_To_CRM_Date__c` | 1 |
| Booking | Default Layout | Agreement Date | `agreementDate` | `Agreement_Date__c` | 1 |
| Booking | Default Layout | Retained Date | `retainedDate` | `Retained_Date__c` | 1 |
| Booking | Default Layout | Max Files Allotted to CRM | `maxFilesAllottedToCrm` | `Max_Files_Allotted_to_CRM__c` | 1 |
| Booking | Default Layout | Paid Amount | `paidAmount` | `paid_amount__c` | 1 |
| Booking | Default Layout | Gift Hamper Date | `giftHamperDate` | `gift_hamper_date__c` | 1 |
| Booking | Default Layout | Received Amount in Total | `Received_Amount_in_Total__c` | `receivedAmountTotal` | 1 |
| Booking | Default Layout | Previous Booking Owner | `previousBookingOwner` | `Previous_Booking_Owner__c` | 1 |
| Booking | Default Layout | Is the Booking Second Owner | `isBookingSecondOwner` | `Is_the_Booking_Second_Owner__c` | 1 |
| Booking | Default Layout | Booking Profile Name | `bookingProfileName` | `Booking_Profile_Name__c` | 1 |
| Booking | Default Layout | Unit Status | `unitStatus` | `Unit_Status__c` | 1 |
| Booking | Default Layout | Welcome Call Done By | `welcomeCallDoneBy` | `Welcome_Call_Done_By__c` | 1 |
| Booking | Default Layout | Gift Hamper Value | `giftHamperValue` | `gift_hamper_Value__c`, `Value__c` | 2 |
| Booking | Default Layout | Booking Sales TL | `bookingSalesTl` | `Owner_s_TL__c` | 1 |
| Booking | Default Layout | Booking Owner | `bookingOwner` | `Booking_Owner__c` | 1 |
| Booking | Default Layout | Property Type | `propertyType` | `Property_Type__c` | 1 |
| Booking | Default Layout | Sales Manager Name | `salesManagerName` | `Sales_Manager_Name__c` | 1 |
| Booking | Default Layout | Pre Booking Cancellation | `preBookingCancellation` | `Pre_Booking_Cancellation__c` | 1 |
| Booking | Default Layout | Lead Source | `leadSource` | `Lead_Source__c` | 1 |
| Booking | Default Layout | Lead - Sub Campaign | `leadSubCampaign` | `Lead_Sub_Campaign__c` | 1 |
| Booking | Default Layout | Customer Master | `customerMaster` | `Customer_Master__c` | 1 |
| Booking | Default Layout | Booking FLS Manager | `bookingFlsManager` | `Owner_s_Manager__c` | 1 |
| Booking | Default Layout | Lead | `lead` | `Lead__c`, `SLead__c` | 2 |
| Booking | Default Layout | Sales User | `salesUser` | `Sales_User__c` | 1 |
| Booking | Default Layout | Booking Amount | `bookingAmount` | `Booking_Amount1__c` | 1 |
| Booking | Default Layout | Client Name | `clientName` | `Client_Name__c` | 1 |
| Booking | Default Layout | Lead Campaign | `leadCampaign` | `Lead_Campaign__c` | 1 |
| Booking | Default Layout | Purchaser Name | `purchaserName` | `Purchaser_Name__c` | 1 |
| Booking | Default Layout | Final Payment On or Before | `finalPaymentOnOrBefore` | `Final_Payment_On_or_Before__c` | 1 |
| Booking | Default Layout | Allotment Letter Date | `allotmentLetterDate` | `Allotment_Letter_Date__c` | 1 |
| Booking | Default Layout | Swapped Date | `swappedDate` | `Swapped_Date__c` | 1 |
| Booking | Default Layout | Swapped By | `swappedBy` | `Swapped_by__c` | 1 |
| Booking | Default Layout | Retained By | `retainedBy` | `Retained_By__c` | 1 |
| Booking | Default Layout | Confirmation Welcome Email Sent Date | `confirmationWelcomeEmailSentDate` | `Confirmation_Welcome_Email_Sent_Date__c` | 1 |
| Booking | Default Layout | Swapped Reason | `swappedReason` | `Swapped_Reason__c` | 1 |
| Booking | Default Layout | Swapped Plot No | `swappedPlotNo` | `Swapped_Plot_No__c` | 1 |
| Booking | Default Layout | Unit | `unit` | `UnitPlot__c`, `Plot__c` | 2 |
| Booking | Default Layout | Project Address | `projectAddress` | `Project_Address__c` | 1 |
| Booking | Default Layout | Received Amount | `receivedAmount` | `Received_Amount__c` | 1 |
| Booking | Default Layout | North By | `northBy` | `North_By__c` | 1 |
| Booking | Default Layout | Plot Land Area | `plotLandArea` | `Plot_Land_Area__c` | 1 |
| Booking | Default Layout | Basic Price | `Basic_Price__c` | `basePrice`, `Basic_Priceswap__c` | 2 |
| Booking | Default Layout | Discount | `Discount__c` | `discountAmount` | 1 |
| Booking | Default Layout | Total Amount | `totalAmount` | `GRAND_TOTAL__c` | 1 |
| Booking | Default Layout | East By | `eastBy` | `East_By__c` | 1 |
| Booking | Default Layout | 4 Side Measurement - FMB Attached | `fourSideMeasurementFmbAttached` | `FMB_Attached__c` | 1 |
| Booking | Default Layout | Unit Facing Direction | `unitFacingDirection` | `Unit_Facing_Direction__c` | 1 |
| Booking | Default Layout | Total Pending | `totalPending` | `Pending__c` | 1 |
| Booking | Default Layout | Pending Self Payment | `pendingSelfPayment` | `Pending_Self_Payment__c` | 1 |
| Booking | Default Layout | West By | `westBy` | `West_By__c` | 1 |
| Booking | Default Layout | Rate per sqft | `Rate_per_sqft__c` | `ratePerSqFt`, `Rate_per_sqftswap__c` | 2 |
| Booking | Default Layout | Balance Amount | `balanceAmount` | `Balance_Amount__c` | 1 |
| Booking | Default Layout | Payment Received from Bank | `paymentReceivedFromBank` | `Payment_Received_from_Bank__c` | 1 |
| Booking | Default Layout | South By | `southBy` | `South_By__c` | 1 |
| Booking | Default Layout | Built up area | `_Built_up_area__c` | `Built_up_area__c` | 1 |
| Booking | Default Layout | Unit Number | `Unit_Number__c` | `Unit_NumberFor__c` | 1 |
| Booking | Default Layout | Calculation Sheet Shared in WhatsApp | `Calculation_Sheet_Shared_in_WhatsApp__c` | `calculationSheetSharedInWhatsapp` | 1 |
| Booking | Default Layout | Google Review Done | `googleReviewDone` | `Google_Review_Done__c` | 1 |
| Booking | Default Layout | Welcome Call Sent | `welcomeCallSent` | `Welcome_Call_Sent__c` | 1 |
| Booking | Default Layout | Welcome Call Notes | `welcomeCallNotes` | `Welcome_Call_Notes__c` | 1 |
| Booking | Default Layout | Calculation Sheet DateTime | `calculationSheetDateTime` | `Calculation_Sheet_DateTime__c` | 1 |
| Booking | Default Layout | Google Review DateTime | `googleReviewDateTime` | `Google_Review_DateTime__c` | 1 |
| Booking | Default Layout | Welcome Call DateTime | `welcomeCallDateTime` | `Welcome_Call_DateTime__c` | 1 |
| Booking | Default Layout | Salutation | `Salutation__c` | `firstApplicantSalutation`, `secondApplicantSalutation`, `Salutation1__c` | 3 |
| Booking | Default Layout | Relation Type | `Relation_Type__c` | `firstApplicantRelationType`, `secondApplicantRelationType`, `Relation_Type1__c` | 3 |
| Booking | Default Layout | Aadhaar Number | `Aadhaar_Number__c` | `firstApplicantAadhaar`, `secondApplicantAadhaar`, `Aadhaar1__c` | 3 |
| Booking | Default Layout | Marital Status | `Marital_Status__c` | `firstApplicantMaritalStatus`, `secondApplicantMaritalStatus`, `Marital_Status1__c` | 3 |
| Booking | Default Layout | Corresponding Address | `Corresponding_Address1__c` | `firstApplicantCorrespondingAddress`, `secondApplicantCorrespondingAddress`, `Communication_Address__c` | 3 |
| Booking | Default Layout | 1st Applicant Date of Birth | `firstApplicantDateOfBirth` | `Date_of_Birth__c` | 1 |
| Booking | Default Layout | PAN Number | `PAN_Number__c` | `firstApplicantPan`, `secondApplicantPan`, `ABCPS1234XPAN_Number1__c`, `PAN_Number3__c` | 4 |
| Booking | Default Layout | 1st Applicant Alternate Number | `firstApplicantAlternateNumber` | `Mobile_Alternate__c` | 1 |
| Booking | Default Layout | Permanent Address | `Permanent_Address__c` | `firstApplicantPermanentAddress`, `secondApplicantPermanentAddress`, `Permanent_Address1__c` | 3 |
| Booking | Default Layout | First Applicant Name | `firstApplicantName` | `First_Applicant_Name__c` | 1 |
| Booking | Default Layout | Nationality | `Nationality__c` | `firstApplicantNationality`, `secondApplicantNationality`, `Nationality1__c` | 3 |
| Booking | Default Layout | 1st Applicant Email ID | `Email__c` | `firstApplicantEmail` | 1 |
| Booking | Default Layout | State | `State__c` | `firstApplicantState` | 1 |
| Booking | Default Layout | First Applicant Photo | `firstApplicantPhoto` | `First_Applicant_Photo__c` | 1 |
| Booking | Default Layout | Son/Daughter/Wife | `Son_Daughter_Wife_of__c` | `firstApplicantRelationshipName`, `secondApplicantRelationshipName`, `Son_Daughter_Wife_of1__c` | 3 |
| Booking | Default Layout | 1st Applicant Mobile Number | `firstApplicantMobile` | `Contact_Number__c` | 1 |
| Booking | Default Layout | District | `District__c` | `firstApplicantDistrict` | 1 |
| Booking | Default Layout | 2nd Applicant Email ID | `secondApplicantEmail` | `Email1__c` | 1 |
| Booking | Default Layout | Second Applicant Photo | `secondApplicantPhoto` | `Second_Applicant_Photo__c` | 1 |
| Booking | Default Layout | Same address as 1st Applicant | `Same_address_as_1st_Applicant__c` | `secondApplicantSameAddress` | 1 |
| Booking | Default Layout | Second Applicant Name | `secondApplicantName` | `Second_Applicant_Name__c` | 1 |
| Booking | Default Layout | Mobile Number | `Mobile_Number_2__c` | `secondApplicantMobile` | 1 |
| Booking | Default Layout | 2nd Applicant Date of Birth | `secondApplicantDateOfBirth` | `Date_of_Birth3__c` | 1 |
| Booking | Default Layout | 2nd Applicant Alternate Number | `secondApplicantAlternateNumber` | `Mobile_Alternate1__c` | 1 |
| Booking | Default Layout | Organization Type | `organizationType` | `Organization_Type__c` | 1 |
| Booking | Default Layout | Industry | `industry` | `Industry__c` | 1 |
| Booking | Default Layout | Referred By | `referredBy` | `Referred_By__c` | 1 |
| Booking | Default Layout | Is Sale Agreement Required | `saleAgreementRequired` | `Is_Sale_Agreement_Required__c` | 1 |
| Booking | Default Layout | Sale Agreement Comments By Customer | `saleAgreementCommentsByCustomer` | `Sale_Agreement_Comments__c` | 1 |
| Booking | Default Layout | Sale Agreement Date | `saleAgreementDate` | `Sale_Agreement_Date__c` | 1 |
| Booking | Default Layout | Agreement request Raised | `agreementRequestRaised` | `Agreement_request_Raised__c` | 1 |
| Booking | Default Layout | Sale Agreement Accepted By Customer | `saleAgreementAcceptedByCustomer` | `Sale_Agreement_Completed__c` | 1 |
| Booking | Default Layout | Payment TimeLine | `Payment_TimeLine__c` | `paymentTimeline` | 1 |
| Booking | Default Layout | Sale Agreement Response By Customer | `saleAgreementResponseByCustomer` | `Sale_Agreement_Response__c` | 1 |
| Booking | Default Layout | Agreement Submit | `agreementSubmit` | `Agreement_Submit__c` | 1 |
| Booking | Default Layout | Funding Type | `fundingType` | `Funding_Type__c` | 1 |
| Booking | Default Layout | NOC Date | `nocDate` | `NOC_Date__c` | 1 |
| Booking | Default Layout | NOC Approval Status | `nocApprovalStatus` | `NOC_Approval_Status__c` | 1 |
| Booking | Default Layout | First Witness Name | `firstWitnessName` | `First_Witness_Name__c` | 1 |
| Booking | Default Layout | First Witness Address Line 1 | `firstWitnessAddressLine1` | `First_Witness_Address_Line_1__c` | 1 |
| Booking | Default Layout | Second Witness Name | `secondWitnessName` | `Second_Witness_Name__c` | 1 |
| Booking | Default Layout | Second Witness Address Line 1 | `secondWitnessAddressLine1` | `Second_Witness_Address_Line_1__c` | 1 |
| Booking | Default Layout | First Witness Aadhar | `firstWitnessAadhar` | `First_Witness_Aadhar__c` | 1 |
| Booking | Default Layout | First Witness Address Line 2 | `firstWitnessAddressLine2` | `First_Witness_Address_Line_2__c` | 1 |
| Booking | Default Layout | Second Witness Aadhar | `secondWitnessAadhar` | `Second_Witness_Aadhar__c` | 1 |
| Booking | Default Layout | Second Witness Address Line 2 | `secondWitnessAddressLine2` | `Second_Witness_Address_Line_2__c` | 1 |
| Booking | Default Layout | Registration Scheduled Date | `registrationScheduledDate` | `Registration_Scheduled_Date__c` | 1 |
| Booking | Default Layout | Sale Deed Accepted by Customer | `saleDeedAcceptedByCustomer` | `Sale_Deed_Accepted__c` | 1 |
| Booking | Default Layout | Registration Done | `registrationDone` | `Registration_Done__c` | 1 |
| Booking | Default Layout | Registration Date | `registrationDate` | `Registration_Date__c` | 1 |
| Booking | Default Layout | Sale Deed Comments by Customer | `saleDeedCommentsByCustomer` | `Sale_Deed_Comments__c` | 1 |
| Booking | Default Layout | Sale Deed Response By Customer | `saleDeedResponseByCustomer` | `Sale_Deed_Response__c` | 1 |
| Booking | Default Layout | Booking Cancellation Reason | `bookingCancellationReason` | `Booking_Cancellation_Reason__c` | 1 |
| Booking | Default Layout | Booking Cancellation Date | `bookingCancellationDate` | `Booking_Cancellation_Date__c` | 1 |
| Booking | Default Layout | Days Between Booking and Cancellation | `daysBetweenBookingAndCancellation` | `Days_Between_Booking_and_Cancellation__c` | 1 |
| Booking | Default Layout | Booking Cancellation Status | `bookingCancellationStatus` | `Booking_Cancellation_Status__c` | 1 |
| Booking | Default Layout | Cancellation Request Raised Date | `cancellationRequestRaisedDate` | `Cancellation_Request_Raised_Date__c` | 1 |
| Booking | Default Layout | CRM Manager | `crmManager` | `CRM_Manager__c` | 1 |
| Booking | Default Layout | Finance User | `financeUser` | `Finance_User__c` | 1 |
| Booking | Default Layout | Last Modified Date | `LastModifiedDate` | `updatedAt` | 1 |
| Booking | Default Layout | Land Owner 1 | `land_Owner_1__c` | `Owner_1__c` | 1 |
| Booking | Default Layout | Created Date | `CreatedDate` | `createdAt` | 1 |
| Booking | Default Layout | Father/Spouse Name | `Father_Spouse_Name__c` | `Father_Spouse_Name1__c` | 1 |
| Booking | Default Layout | Name of Spouse | `Name_of_Spouse__c` | `Name_of_Spouse1__c` | 1 |
| Booking | Default Layout | Son/Daughter/Wife of | `Son_Daughter_Wife_of_first__c` | `Son_Daughter_Wife_Of_Second__c` | 1 |
| Booking | Default Layout | Address Line1 | `Address_Line1__c` | `Address_Line1_1__c`, `Address_Line1_2__c`, `Address_Line3__c` | 3 |
| Booking | Default Layout | Address Line2 | `Address_Line2__c` | `Address_Line2_2__c`, `Address_Line2_1__c` | 2 |
| Booking | Default Layout | Age | `Age__c` | `Age2__c` | 1 |
| Booking | Default Layout | Anniverssary Date | `Anniverssary_Date__c` | `Anniverssary_Date1__c`, `Anniverssary_Date3__c` | 2 |
| Booking | Default Layout | Citizen of/Status(NRI/POI) | `Citizen_of_Status_NRI_POI__c` | `Citizen_of_Status_NRI_POI1__c` | 1 |
| Booking | Default Layout | City | `City1__c` | `City2__c`, `City3__c` | 2 |
| Booking | Default Layout | Club house | `Club_House__c` | `Club_Houseswap__c` | 1 |
| Booking | Default Layout | Contact Telephone Number | `Contact_Telephone_Number__c` | `Contact_Telephone_Number1__c` | 1 |
| Booking | Default Layout | Country | `Country__c` | `Country1__c`, `Country3__c`, `Country2__c` | 3 |
| Booking | Default Layout | Date of Booking | `Date_of_Booking__c` | `Date_of_Bookingswap__c` | 1 |
| Booking | Default Layout | Designation | `Designation__c` | `Designation1__c` | 1 |
| Booking | Default Layout | Educational Qualifications | `Educational_Qualifications__c` | `Educational_Qualifications1__c`, `Educational_Qualifications3__c` | 2 |
| Booking | Default Layout | Gender | `Gender__c` | `Gender1__c` | 1 |
| Booking | Default Layout | House Number | `House_Number__c` | `House_Number1__c`, `House_Number2__c` | 2 |
| Booking | Default Layout | Last Name/SurName | `Last_Name_SurName__c` | `Last_Name_SurName1__c`, `Last_Name_SurName3__c` | 2 |
| Booking | Default Layout | Middle Name | `Middle_Name__c` | `Middle_Name3__c`, `Middle_Name1__c` | 2 |
| Booking | Default Layout | Mobile Primary | `Mobile_Primary__c` | `Mobile_Primary1__c`, `Mobile_Primary3__c`, `Mobile_Primary2__c` | 3 |
| Booking | Default Layout | Name of Company | `Name_of_Company__c` | `Name_of_Company1__c` | 1 |
| Booking | Default Layout | Number of Children | `Number_of_Children__c` | `Number_of_Children1__c` | 1 |
| Booking | Default Layout | Occupation | `Occupation__c` | `Occupation1__c` | 1 |
| Booking | Default Layout | OCI No. | `OCI_No__c` | `OCI_No1__c` | 1 |
| Booking | Default Layout | Organisation /Designation | `Organisation_Designation__c` | `Organisation_Designation1__c`, `Organisation_Designation3__c` | 2 |
| Booking | Default Layout | Others | `Others__c` | `Others2__c`, `Others3__c` | 2 |
| Booking | Default Layout | Passport/Aadhar | `Passport_Aadhar__c` | `Passport_Aadhar_1__c` | 1 |
| Booking | Default Layout | Passport No. | `Passport_PI_no__c` | `Passport_PI_no1__c` | 1 |
| Booking | Default Layout | Permenant Adress | `Permenant_Adress__c` | `Permenant_Adress1__c` | 1 |
| Booking | Default Layout | Pincode | `Pincode__c` | `Pincode2__c`, `Pincode1__c`, `Pincode3__c` | 3 |
| Booking | Default Layout | Profession | `Profession__c` | `Profession3__c`, `Profession1__c` | 2 |
| Booking | Default Layout | Residential Status | `Residential_Status__c` | `Residential_Status1__c` | 1 |
| Booking | Default Layout | Corpus Fund | `Corpus_Fund__c` | `Corpus_Fundswap__c` | 1 |
| Booking | Default Layout | GST | `GST__c` | `GSTswap__c` | 1 |
| Booking | Default Layout | Infrastructure Charges per sqft | `Infrastructure_Charges_per_sqft__c` | `Infrastructure_Charges_per_sqftwsap__c` | 1 |
| Booking | Default Layout | Maintenance Charge | `Maintenance_Charge__c` | `Maintenance_Chargeswap__c` | 1 |
| Lead | Default Layout | Owner | `owner` | `ownerName` | 1 |
| Lead | Default Layout | Last Modified Date | `updated_at` | `sf_Last_Modified_Date__c` | 1 |
| Lead | Default Layout | Lead Record Type | `sf_Lead_Record_Type__c` | `sf_RecordTypeId` | 1 |
| Lead | Default Layout | Created By | `created_by` | `sf_Created_By__c` | 1 |
| Lead | Default Layout | Lead Sub Source | `leadSubSource` | `sf_Lead_Sub_Source__c` | 1 |
| Lead | Default Layout | Secondary Phone | `mobile` | `secondaryPhone` | 1 |
| Lead | Default Layout | Industry | `industry` | `sf_Industry__c` | 1 |
| Lead | Default Layout | Lead Source | `source` | `sf_Lead_source__c` | 1 |
| Lead | Default Layout | Lead Status | `status` | `sf_Lead_Status__c` | 1 |
| Lead | Default Layout | First Campaign | `firstCampaign` | `sf_First_Campaign__c` | 1 |
| Lead | Default Layout | First Sub Source | `firstSubSource` | `sf_First_Sub_Source__c` | 1 |
| Lead | Default Layout | Last Sub Source | `lastSubSource` | `sf_Last_Sub_Source__c` | 1 |
| Lead | Default Layout | Preferred Location | `preferredLocation` | `sf_Preferred_location__c` | 1 |
| Lead | Default Layout | Date Of Birth | `dateOfBirth` | `sf_Date_of_Birth__c` | 1 |
| Lead | Default Layout | Budget | `budget` | `sf_Budget__c` | 1 |
| Lead | Default Layout | Notes | `notes` | `sf_Comments__c`, `sf_Notes__c` | 2 |
| Lead | Default Layout | Occupation | `occupation` | `sf_Occupation__c` | 1 |
| Lead | Default Layout | Secondary Country Code | `secondaryCountryCode` | `sf_Secondary_Country_Code__c` | 1 |
| Lead | Default Layout | Property Type | `svc_property_type` | `propertyType` | 1 |
| Lead | Default Layout | Last Note | `sf_Last_Note__c` | `sf_Remark__c` | 1 |
| Lead | Default Layout | Maximum Budget | `svc_maximum_budget` | `sf_Maximum_Budget__c` | 1 |
| Lead | Default Layout | Maximum Investment(in Lakhs) | `sf_Maximum_Investment_in_Lakhs__c` | `sf_Maximum_Investment_in_Lakhs1__c` | 1 |
| RRQueue | Default Layout | Type | `type` | `category` | 1 |
| RRQueueMember | Default Layout | Last Assigned Time | `lastAssignedAt` | `lastAssignedTime` | 1 |
| SiteVisit | Default Layout | Transport Arrangement | `schedule_transport` | `sf_Transport_Arrangement__c` | 1 |
| SiteVisit | Default Layout | Awaited SiteVisit | `sf_Awaited_SiteVisit__c` | `sf_Awaited_SiteVisit1__c` | 1 |
| SiteVisit | test | Awaited SiteVisit | `sf_Awaited_SiteVisit__c` | `sf_Awaited_SiteVisit1__c` | 1 |
| Unit | Default Layout | Opportunity | `Opportunity__c` | `Bookingdate__c` | 1 |
| Unit | Default Layout | Corpus Fund Amount | `Corpus_Fund_Amount__c` | Repeated placement of the kept field | 1 |
| Unit | test | Opportunity | `Opportunity__c` | `Bookingdate__c` | 1 |

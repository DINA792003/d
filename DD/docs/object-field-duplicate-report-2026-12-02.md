# CRM Object Field Duplicate Report

**Generated:** 2 December 2026
**Source:** Live CRM field metadata, requested with system and inactive fields included.

## Scope and method

- Objects returned to the current Admin session: 16.
- Field definitions examined: 1558.
- Duplicate displayed-label groups: 209. Labels are grouped case-insensitively after Unicode normalization, trimming, and collapsing whitespace.
- Case-insensitive internal-name collision groups: 1.
- Exact internal-name duplicate groups: 0.
- This report includes inactive and system fields. “Visible” refers to the field metadata visibility flag, not a particular page layout.
- The Company object is not included because it is hidden from the current non-Super-Admin account. The report covers all objects returned to this session, not that restricted object.

## Current status after field-definition cleanup

A fresh live scan on 2 December 2026 found 1,311 field definitions across the same 16 Admin-visible objects. There are now **5 duplicate-label groups** and **0 case-insensitive field-name collisions**. The four removable Lead duplicates (`secondaryPhone`, `propertyType`, `createdAt`, and `ownerName`) were deleted. Lead report-catalog fields now defer to an existing field with the same label, so deleted aliases are not recreated or returned as duplicates.

The five remaining duplicate-label groups are protected by system/standard-field deletion rules:

| Object | Duplicate label | Fields still present |
|---|---|---|
| Lead | Last Modified Date | `updated_at`, `sf_Last_Modified_Date__c` |
| Lead | Lead Sub Source | `leadSubSource`, `sf_Lead_Sub_Source__c` |
| RRQueue | Type | `type`, `category` |
| RRQueueMember | Last Assigned Time | `lastAssignedAt`, `lastAssignedTime` |
| SiteVisit | Awaited SiteVisit | `sf_Awaited_SiteVisit__c`, `sf_Awaited_SiteVisit1__c` |

The API rejects deletion of the protected fields; they were left unchanged. Company remains excluded because the current account cannot view it. Active layouts also remain free of duplicate displayed labels; see the [layout cleanup execution report](./object-field-layout-cleanup-execution-2026-12-02.md).

## Baseline summary by object before definition cleanup

| Object | Field definitions | Duplicate labels | Case-insensitive name conflicts | Exact name duplicates |
|---|---:|---:|---:|---:|
| Activity (Activity) | 0 | 0 | 0 | 0 |
| Booking (Booking) | 670 | 179 | 1 | 0 |
| Call Detail (CallDetail) | 24 | 0 | 0 | 0 |
| Enquiry (Enquiry) | 35 | 0 | 0 | 0 |
| Follow-up (FollowUp) | 33 | 0 | 0 | 0 |
| Lead (Lead) | 392 | 25 | 0 | 0 |
| Payment Installment (PaymentInstallment) | 26 | 0 | 0 | 0 |
| Project (Project) | 21 | 0 | 0 | 0 |
| Quotation (Quotation) | 56 | 0 | 0 | 0 |
| Receipt (Receipt) | 30 | 0 | 0 | 0 |
| Round Robin (RRQueue) | 29 | 1 | 0 | 0 |
| Round Robin Member (RRQueueMember) | 33 | 1 | 0 | 0 |
| Site Visit (SiteVisit) | 85 | 2 | 0 | 0 |
| Task (Task) | 24 | 0 | 0 | 0 |
| Unit (Unit) | 82 | 1 | 0 | 0 |
| Users (User) | 18 | 0 | 0 | 0 |
| **Total** | **1558** | **209** | **1** | **0** |

## Baseline duplicate displayed labels before definition cleanup

### Booking (Booking) — 179 groups

- **1st Applicant Alternate Number** — `firstApplicantAlternateNumber` (phone; active, visible, non-system); `Mobile_Alternate__c` (phone; active, visible, non-system)
- **1st Applicant Date of Birth** — `Date_of_Birth__c` (date; active, visible, non-system); `firstApplicantDateOfBirth` (date; active, visible, non-system)
- **1st Applicant Email ID** — `Email__c` (email; active, visible, non-system); `firstApplicantEmail` (email; inactive, visible, non-system)
- **1st Applicant Mobile Number** — `Contact_Number__c` (phone; active, visible, non-system); `firstApplicantMobile` (phone; active, visible, non-system)
- **2nd Applicant Alternate Number** — `Mobile_Alternate1__c` (phone; active, visible, non-system); `secondApplicantAlternateNumber` (phone; active, visible, non-system)
- **2nd Applicant Date of Birth** — `Date_of_Birth3__c` (date; active, visible, non-system); `secondApplicantDateOfBirth` (date; active, visible, non-system)
- **2nd Applicant Email ID** — `Email1__c` (email; active, visible, non-system); `secondApplicantEmail` (email; active, visible, non-system)
- **4 Side Measurement - FMB Attached** — `FMB_Attached__c` (checkbox; active, visible, non-system); `fourSideMeasurementFmbAttached` (checkbox; active, visible, non-system)
- **Aadhaar Number** — `Aadhaar_Number__c` (text; active, visible, non-system); `Aadhaar1__c` (text; active, visible, non-system); `firstApplicantAadhaar` (text; inactive, visible, non-system); `secondApplicantAadhaar` (text; active, visible, non-system)
- **Address Line1** — `Address_Line1__c` (text; active, visible, non-system); `Address_Line1_1__c` (text; active, visible, non-system); `Address_Line1_2__c` (text; active, visible, non-system); `Address_Line3__c` (text; active, visible, non-system)
- **Address Line2** — `Address_Line2__c` (text; active, visible, non-system); `Address_Line2_1__c` (text; active, visible, non-system); `Address_Line2_2__c` (text; active, visible, non-system)
- **Age** — `Age__c` (number; active, visible, non-system); `Age2__c` (number; active, visible, non-system)
- **Agreement Date** — `Agreement_Date__c` (dateTime; active, visible, non-system); `agreementDate` (date; active, visible, non-system)
- **Agreement request Raised** — `Agreement_request_Raised__c` (checkbox; active, visible, non-system); `agreementRequestRaised` (checkbox; active, visible, non-system)
- **Agreement Submit** — `Agreement_Submit__c` (dateTime; active, visible, non-system); `agreementSubmit` (checkbox; active, visible, non-system)
- **Allotment Letter Date** — `Allotment_Letter_Date__c` (date; active, visible, non-system); `allotmentLetterDate` (date; active, visible, non-system)
- **Anniverssary Date** — `Anniverssary_Date__c` (date; active, visible, non-system); `Anniverssary_Date1__c` (date; active, visible, non-system); `Anniverssary_Date3__c` (date; active, visible, non-system)
- **Approval Status (label variants: Approval Status / Approval status)** — `Approval_status__c` (text; active, visible, non-system); `approvalStatus` (text; active, visible, non-system)
- **Balance Amount** — `Balance_Amount__c` (number; active, visible, non-system); `balanceAmount` (currency; active, visible, non-system)
- **Bank Executive Name** — `Bank_Executive_Name__c` (text; inactive, visible, non-system); `bankExecutiveName` (text; active, visible, non-system)
- **Bank Status** — `Bank_Status__c` (text; active, visible, non-system); `bankStatus` (text; active, visible, non-system)
- **Basic Price** — `basePrice` (currency; active, visible, non-system); `Basic_Price__c` (currency; active, visible, non-system); `Basic_Priceswap__c` (currency; active, visible, non-system)
- **Booking Amount** — `Booking_Amount1__c` (currency; active, visible, non-system); `bookingAmount` (currency; active, visible, non-system)
- **Booking Cancellation Date** — `Booking_Cancellation_Date__c` (date; active, visible, non-system); `bookingCancellationDate` (date; active, visible, non-system)
- **Booking Cancellation Reason** — `Booking_Cancellation_Reason__c` (longText; active, visible, non-system); `bookingCancellationReason` (longText; active, visible, non-system)
- **Booking Cancellation Status** — `Booking_Cancellation_Status__c` (text; active, visible, non-system); `bookingCancellationStatus` (text; active, visible, non-system)
- **Booking Date** — `Booking_Date__c` (date; active, visible, non-system); `bookingDate` (date; active, visible, non-system)
- **Booking Day** — `Booking_Day__c` (text; active, visible, non-system); `bookingDay` (text; active, visible, non-system)
- **Booking FLS Manager** — `bookingFlsManager` (text; active, visible, non-system); `Owner_s_Manager__c` (text; active, visible, non-system)
- **Booking ID** — `bookingNumber` (text; inactive, visible, non-system); `Name` (text; active, visible, non-system)
- **Booking Owner** — `Booking_Owner__c` (text; active, visible, non-system); `bookingOwner` (lookup; active, visible, non-system)
- **Booking Profile Name** — `Booking_Profile_Name__c` (text; active, visible, non-system); `bookingProfileName` (text; active, visible, non-system)
- **Booking Sales TL** — `bookingSalesTl` (text; active, visible, non-system); `Owner_s_TL__c` (text; active, visible, non-system)
- **Built up area** — `_Built_up_area__c` (number; active, visible, non-system); `Built_up_area__c` (number; active, visible, non-system)
- **Calculation Sheet DateTime** — `Calculation_Sheet_DateTime__c` (dateTime; active, visible, non-system); `calculationSheetDateTime` (dateTime; active, visible, non-system)
- **Calculation Sheet Shared in WhatsApp** — `Calculation_Sheet_Shared_in_WhatsApp__c` (checkbox; active, visible, non-system); `calculationSheetSharedInWhatsapp` (checkbox; active, visible, non-system)
- **Cancellation Request Raised Date** — `Cancellation_Request_Raised_Date__c` (dateTime; active, visible, non-system); `cancellationRequestRaisedDate` (date; active, visible, non-system)
- **Citizen of/Status(NRI/POI)** — `Citizen_of_Status_NRI_POI__c` (text; active, visible, non-system); `Citizen_of_Status_NRI_POI1__c` (text; active, visible, non-system)
- **City** — `City1__c` (text; active, visible, non-system); `City2__c` (text; active, visible, non-system); `City3__c` (text; active, visible, non-system)
- **Client Name** — `Client_Name__c` (text; active, visible, non-system); `clientName` (text; active, visible, non-system)
- **Club House (label variants: Club House / Club house)** — `Club_House__c` (currency; active, visible, non-system); `Club_Houseswap__c` (currency; active, visible, non-system)
- **Confirmation Welcome Email Sent Date** — `Confirmation_Welcome_Email_Sent_Date__c` (date; active, visible, non-system); `confirmationWelcomeEmailSentDate` (date; active, visible, non-system)
- **Contact Telephone Number** — `Contact_Telephone_Number__c` (phone; active, visible, non-system); `Contact_Telephone_Number1__c` (phone; active, visible, non-system)
- **Corpus Fund** — `Corpus_Fund__c` (currency; active, visible, non-system); `Corpus_Fundswap__c` (currency; active, visible, non-system)
- **Corresponding Address** — `Communication_Address__c` (longText; active, visible, non-system); `Corresponding_Address1__c` (longText; active, visible, non-system); `firstApplicantCorrespondingAddress` (longText; active, visible, non-system); `secondApplicantCorrespondingAddress` (longText; active, visible, non-system)
- **Country** — `Country__c` (text; active, visible, non-system); `Country1__c` (text; active, visible, non-system); `Country2__c` (text; active, visible, non-system); `Country3__c` (text; active, visible, non-system)
- **Created Date** — `createdAt` (dateTime; active, visible, non-system); `CreatedDate` (dateTime; active, visible, non-system)
- **CRM Manager** — `CRM_Manager__c` (text; active, visible, non-system); `crmManager` (text; active, visible, non-system)
- **Customer Master** — `Customer_Master__c` (text; active, visible, non-system); `customerMaster` (text; active, visible, non-system)
- **Date of Booking** — `Date_of_Booking__c` (date; active, visible, non-system); `Date_of_Bookingswap__c` (date; active, visible, non-system)
- **Days Between Booking and Cancellation** — `Days_Between_Booking_and_Cancellation__c` (number; active, visible, non-system); `daysBetweenBookingAndCancellation` (number; active, visible, non-system)
- **Designation** — `Designation__c` (text; active, visible, non-system); `Designation1__c` (text; active, visible, non-system)
- **Discount** — `Discount__c` (currency; active, visible, non-system); `discountAmount` (currency; active, visible, non-system)
- **District** — `District__c` (text; active, visible, non-system); `firstApplicantDistrict` (text; active, visible, non-system)
- **East By** — `East_By__c` (text; active, visible, non-system); `eastBy` (text; active, visible, non-system)
- **Educational Qualifications** — `Educational_Qualifications__c` (text; active, visible, non-system); `Educational_Qualifications1__c` (text; active, visible, non-system); `Educational_Qualifications3__c` (text; active, visible, non-system)
- **Father/Spouse Name** — `Father_Spouse_Name__c` (text; active, visible, non-system); `Father_Spouse_Name1__c` (text; active, visible, non-system)
- **Final NOC Approval Status** — `Final_NOC_Approval_Status__c` (text; active, visible, non-system); `finalNocApprovalStatus` (text; active, visible, non-system)
- **Final Payment On or Before** — `Final_Payment_On_or_Before__c` (date; active, visible, non-system); `finalPaymentOnOrBefore` (date; active, visible, non-system)
- **Finance User** — `Finance_User__c` (text; active, visible, non-system); `financeUser` (text; active, visible, non-system)
- **First Applicant Name** — `First_Applicant_Name__c` (text; active, visible, non-system); `firstApplicantName` (text; active, visible, non-system)
- **First Applicant Photo** — `First_Applicant_Photo__c` (longText; active, visible, non-system); `firstApplicantPhoto` (text; active, visible, non-system)
- **First Witness Aadhar** — `First_Witness_Aadhar__c` (text; active, visible, non-system); `firstWitnessAadhar` (text; active, visible, non-system)
- **First Witness Address Line 1** — `First_Witness_Address_Line_1__c` (text; active, visible, non-system); `firstWitnessAddressLine1` (longText; active, visible, non-system)
- **First Witness Address Line 2** — `First_Witness_Address_Line_2__c` (text; active, visible, non-system); `firstWitnessAddressLine2` (longText; active, visible, non-system)
- **First Witness Name** — `First_Witness_Name__c` (text; active, visible, non-system); `firstWitnessName` (text; active, visible, non-system)
- **Funding Type** — `Funding_Type__c` (text; active, visible, non-system); `fundingType` (text; active, visible, non-system)
- **Gender** — `Gender__c` (text; active, visible, non-system); `Gender1__c` (text; active, visible, non-system)
- **Gift Hamper Date (label variants: Gift Hamper Date / Gift hamper date)** — `gift_hamper_date__c` (date; active, visible, non-system); `giftHamperDate` (date; active, visible, non-system)
- **Gift Hamper Name (label variants: Gift Hamper Name / Gift hamper name)** — `gift_hamper_name__c` (text; active, visible, non-system); `giftHamperName` (text; inactive, visible, non-system)
- **Gift Hamper Value (label variants: Gift Hamper Value / gift hamper Value / Gift hamper Value)** — `gift_hamper_Value__c` (currency; active, visible, non-system); `giftHamperValue` (currency; active, visible, non-system); `Value__c` (currency; active, visible, non-system)
- **Google Review DateTime** — `Google_Review_DateTime__c` (dateTime; active, visible, non-system); `googleReviewDateTime` (dateTime; active, visible, non-system)
- **Google Review Done** — `Google_Review_Done__c` (checkbox; active, visible, non-system); `googleReviewDone` (checkbox; active, visible, non-system)
- **GST** — `GST__c` (number; active, visible, non-system); `GSTswap__c` (number; active, visible, non-system)
- **House Number** — `House_Number__c` (number; active, visible, non-system); `House_Number1__c` (number; active, visible, non-system); `House_Number2__c` (number; active, visible, non-system)
- **Industry** — `industry` (text; active, visible, non-system); `Industry__c` (text; active, visible, non-system)
- **Infrastructure Charges per sqft** — `Infrastructure_Charges_per_sqft__c` (currency; active, visible, non-system); `Infrastructure_Charges_per_sqftwsap__c` (currency; active, visible, non-system)
- **Is Sale Agreement Required** — `Is_Sale_Agreement_Required__c` (text; active, visible, non-system); `saleAgreementRequired` (checkbox; active, visible, non-system)
- **Is Swapped** — `Is_Swapped__c` (checkbox; active, visible, non-system); `isSwapped` (checkbox; active, visible, non-system)
- **Is the Booking Second Owner** — `Is_the_Booking_Second_Owner__c` (checkbox; active, visible, non-system); `isBookingSecondOwner` (checkbox; active, visible, non-system)
- **land Owner 1 (label variants: land Owner 1 / Land Owner 1)** — `land_Owner_1__c` (number; active, visible, non-system); `Owner_1__c` (number; active, visible, non-system)
- **Land Owner 2** — `land_Owner_2__c` (number; active, visible, non-system); `Land_Owner_2__c` (number; active, visible, non-system)
- **Last Modified Date** — `LastModifiedDate` (dateTime; active, visible, non-system); `updatedAt` (dateTime; active, visible, non-system)
- **Last Name/SurName** — `Last_Name_SurName__c` (text; active, visible, non-system); `Last_Name_SurName1__c` (text; active, visible, non-system); `Last_Name_SurName3__c` (text; active, visible, non-system)
- **Lead** — `lead` (lookup; active, visible, non-system); `Lead__c` (text; active, visible, non-system); `SLead__c` (text; active, visible, non-system)
- **Lead - Sub Campaign** — `Lead_Sub_Campaign__c` (text; active, visible, non-system); `leadSubCampaign` (text; active, visible, non-system)
- **Lead Campaign** — `Lead_Campaign__c` (text; active, visible, non-system); `leadCampaign` (text; active, visible, non-system)
- **Lead Category** — `Lead_Category__c` (text; active, visible, non-system); `leadCategory` (text; active, visible, non-system)
- **Lead Source** — `Lead_Source__c` (text; active, visible, non-system); `leadSource` (text; active, visible, non-system)
- **Maintenance Charge** — `Maintenance_Charge__c` (currency; active, visible, non-system); `Maintenance_Chargeswap__c` (currency; active, visible, non-system)
- **Marital Status** — `firstApplicantMaritalStatus` (text; active, visible, non-system); `Marital_Status__c` (text; active, visible, non-system); `Marital_Status1__c` (text; active, visible, non-system); `secondApplicantMaritalStatus` (text; active, visible, non-system)
- **Max Files Allotted to CRM** — `Max_Files_Allotted_to_CRM__c` (number; active, visible, non-system); `maxFilesAllottedToCrm` (number; active, visible, non-system)
- **Middle Name** — `Middle_Name__c` (text; active, visible, non-system); `Middle_Name1__c` (text; active, visible, non-system); `Middle_Name3__c` (text; active, visible, non-system)
- **Mobile Number** — `Mobile_Number_2__c` (phone; active, visible, non-system); `secondApplicantMobile` (phone; active, visible, non-system)
- **Mobile Primary** — `Mobile_Primary__c` (phone; active, visible, non-system); `Mobile_Primary1__c` (phone; active, visible, non-system); `Mobile_Primary2__c` (phone; active, visible, non-system); `Mobile_Primary3__c` (phone; active, visible, non-system)
- **Name of Company** — `Name_of_Company__c` (text; active, visible, non-system); `Name_of_Company1__c` (text; active, visible, non-system)
- **Name of Spouse** — `Name_of_Spouse__c` (text; active, visible, non-system); `Name_of_Spouse1__c` (text; active, visible, non-system)
- **Nationality** — `firstApplicantNationality` (text; active, visible, non-system); `Nationality__c` (text; active, visible, non-system); `Nationality1__c` (text; active, visible, non-system); `secondApplicantNationality` (text; active, visible, non-system)
- **NOC Approval Status** — `NOC_Approval_Status__c` (text; active, visible, non-system); `nocApprovalStatus` (text; active, visible, non-system)
- **NOC Date** — `NOC_Date__c` (date; active, visible, non-system); `nocDate` (date; active, visible, non-system)
- **NOC Stage** — `NOC_Stage__c` (text; active, visible, non-system); `nocStage` (text; active, visible, non-system)
- **North By** — `North_By__c` (text; active, visible, non-system); `northBy` (text; active, visible, non-system)
- **Number of Children** — `Number_of_Children__c` (number; active, visible, non-system); `Number_of_Children1__c` (number; active, visible, non-system)
- **Occupation** — `Occupation__c` (text; active, visible, non-system); `Occupation1__c` (text; active, visible, non-system)
- **OCI No.** — `OCI_No__c` (text; active, visible, non-system); `OCI_No1__c` (text; active, visible, non-system)
- **Organisation /Designation** — `Organisation_Designation__c` (text; active, visible, non-system); `Organisation_Designation1__c` (text; active, visible, non-system); `Organisation_Designation3__c` (text; active, visible, non-system)
- **Organization Type** — `Organization_Type__c` (text; active, visible, non-system); `organizationType` (text; active, visible, non-system)
- **Others** — `Others__c` (checkbox; active, visible, non-system); `Others2__c` (text; active, visible, non-system); `Others3__c` (text; active, visible, non-system)
- **Paid Amount (label variants: Paid Amount / Paid amount)** — `paid_amount__c` (currency; active, visible, non-system); `paidAmount` (currency; active, visible, non-system)
- **PAN Number (label variants: PAN Number / PAN number)** — `ABCPS1234XPAN_Number1__c` (text; active, visible, non-system); `firstApplicantPan` (text; active, visible, non-system); `PAN_Number__c` (text; active, visible, non-system); `PAN_Number3__c` (text; active, visible, non-system); `secondApplicantPan` (text; active, visible, non-system)
- **Passport No.** — `Passport_PI_no__c` (text; active, visible, non-system); `Passport_PI_no1__c` (text; active, visible, non-system)
- **Passport/Aadhar (label variants: Passport/Aadhar / Passport/aadhar)** — `Passport_Aadhar__c` (text; active, visible, non-system); `Passport_Aadhar_1__c` (text; active, visible, non-system)
- **Payment Received from Bank** — `Payment_Received_from_Bank__c` (currency; active, visible, non-system); `paymentReceivedFromBank` (currency; active, visible, non-system)
- **Payment TimeLine** — `Payment_TimeLine__c` (text; active, visible, non-system); `paymentTimeline` (text; active, visible, non-system)
- **Pending Self Payment** — `Pending_Self_Payment__c` (currency; active, visible, non-system); `pendingSelfPayment` (currency; active, visible, non-system)
- **Permanent Address (label variants: Permanent Address / Permanent address)** — `firstApplicantPermanentAddress` (longText; active, visible, non-system); `Permanent_Address__c` (longText; active, visible, non-system); `Permanent_Address1__c` (longText; active, visible, non-system); `secondApplicantPermanentAddress` (longText; active, visible, non-system)
- **Permenant Adress** — `Permenant_Adress__c` (longText; active, visible, non-system); `Permenant_Adress1__c` (longText; active, visible, non-system)
- **Pincode** — `Pincode__c` (text; active, visible, non-system); `Pincode1__c` (text; active, visible, non-system); `Pincode2__c` (number; active, visible, non-system); `Pincode3__c` (text; active, visible, non-system)
- **Plot Land Area** — `Plot_Land_Area__c` (number; active, visible, non-system); `plotLandArea` (number; active, visible, non-system)
- **Plot Sq.ft** — `Plot_Sq_ft__c` (number; active, visible, non-system); `plotSqFt` (number; active, visible, non-system)
- **Pre Booking Cancellation** — `Pre_Booking_Cancellation__c` (checkbox; active, visible, non-system); `preBookingCancellation` (checkbox; active, visible, non-system)
- **Previous Booking Owner** — `Previous_Booking_Owner__c` (text; active, visible, non-system); `previousBookingOwner` (text; active, visible, non-system)
- **Profession** — `Profession__c` (text; active, visible, non-system); `Profession1__c` (text; active, visible, non-system); `Profession3__c` (text; active, visible, non-system)
- **Project** — `project` (lookup; active, visible, non-system); `Project__c` (text; active, visible, non-system)
- **Project Address** — `Project_Address__c` (text; active, visible, non-system); `projectAddress` (text; active, visible, non-system)
- **Property Type** — `Property_Type__c` (text; active, visible, non-system); `propertyType` (text; active, visible, non-system)
- **Purchaser Name** — `Purchaser_Name__c` (text; active, visible, non-system); `purchaserName` (text; active, visible, non-system)
- **Push To CRM Aging** — `Push_To_CRM_Aging__c` (text; active, visible, non-system); `pushToCrmAging` (date; active, visible, non-system)
- **Pushed to CRM Date** — `Pushed_to_CRM_Date__c` (dateTime; active, visible, non-system); `pushedToCrmDate` (date; active, visible, non-system)
- **Rate per sqft** — `Rate_per_sqft__c` (currency; active, visible, non-system); `Rate_per_sqftswap__c` (currency; active, visible, non-system); `ratePerSqFt` (currency; active, visible, non-system)
- **Received Amount** — `Received_Amount__c` (currency; active, visible, non-system); `receivedAmount` (currency; active, visible, non-system)
- **Received Amount in Total** — `Received_Amount_in_Total__c` (number; active, visible, non-system); `receivedAmountTotal` (currency; active, visible, non-system)
- **Referred By** — `Referred_By__c` (text; active, visible, non-system); `referredBy` (text; active, visible, non-system)
- **Registration Date** — `Registration_Date__c` (date; active, visible, non-system); `registrationDate` (date; active, visible, non-system)
- **Registration Done** — `Registration_Done__c` (checkbox; active, visible, non-system); `registrationDone` (checkbox; active, visible, non-system)
- **Registration Scheduled Date** — `Registration_Scheduled_Date__c` (dateTime; active, visible, non-system); `registrationScheduledDate` (date; active, visible, non-system)
- **Relation Type** — `firstApplicantRelationType` (text; active, visible, non-system); `Relation_Type__c` (text; active, visible, non-system); `Relation_Type1__c` (text; active, visible, non-system); `secondApplicantRelationType` (text; active, visible, non-system)
- **Residential Status** — `Residential_Status__c` (text; active, visible, non-system); `Residential_Status1__c` (text; active, visible, non-system)
- **Retained By** — `Retained_By__c` (text; active, visible, non-system); `retainedBy` (text; active, visible, non-system)
- **Retained Date** — `Retained_Date__c` (date; active, visible, non-system); `retainedDate` (date; active, visible, non-system)
- **Sale Agreement Accepted By Customer** — `Sale_Agreement_Completed__c` (checkbox; active, visible, non-system); `saleAgreementAcceptedByCustomer` (checkbox; active, visible, non-system)
- **Sale Agreement Comments By Customer** — `Sale_Agreement_Comments__c` (text; active, visible, non-system); `saleAgreementCommentsByCustomer` (longText; active, visible, non-system)
- **Sale Agreement Date** — `Sale_Agreement_Date__c` (date; active, visible, non-system); `saleAgreementDate` (date; active, visible, non-system)
- **Sale Agreement Response By Customer** — `Sale_Agreement_Response__c` (checkbox; active, visible, non-system); `saleAgreementResponseByCustomer` (checkbox; active, visible, non-system)
- **Sale Deed Accepted by Customer** — `Sale_Deed_Accepted__c` (checkbox; active, visible, non-system); `saleDeedAcceptedByCustomer` (checkbox; active, visible, non-system)
- **Sale Deed Comments by Customer (label variants: Sale Deed Comments by Customer / Sale Deed Comments By Customer)** — `Sale_Deed_Comments__c` (text; active, visible, non-system); `saleDeedCommentsByCustomer` (longText; active, visible, non-system)
- **Sale Deed Response By Customer** — `Sale_Deed_Response__c` (checkbox; active, visible, non-system); `saleDeedResponseByCustomer` (checkbox; active, visible, non-system)
- **Sales Manager Name** — `Sales_Manager_Name__c` (text; active, visible, non-system); `salesManagerName` (text; active, visible, non-system)
- **Sales User** — `Sales_User__c` (text; active, visible, non-system); `salesUser` (text; active, visible, non-system)
- **Salutation** — `firstApplicantSalutation` (text; active, visible, non-system); `Salutation__c` (text; active, visible, non-system); `Salutation1__c` (text; active, visible, non-system); `secondApplicantSalutation` (text; active, visible, non-system)
- **Same address as 1st Applicant** — `Same_address_as_1st_Applicant__c` (checkbox; active, visible, non-system); `secondApplicantSameAddress` (checkbox; active, visible, non-system)
- **Sanction Date** — `Sanction_Date__c` (dateTime; active, visible, non-system); `sanctionDate` (date; active, visible, non-system)
- **Second Applicant Name** — `Second_Applicant_Name__c` (text; active, visible, non-system); `secondApplicantName` (text; active, visible, non-system)
- **Second Applicant Photo** — `Second_Applicant_Photo__c` (longText; active, visible, non-system); `secondApplicantPhoto` (text; active, visible, non-system)
- **Second Owner Push To CRM Date** — `Second_Owner_Push_To_CRM_Date__c` (dateTime; active, visible, non-system); `secondOwnerPushToCrmDate` (date; active, visible, non-system)
- **Second Witness Aadhar** — `Second_Witness_Aadhar__c` (text; active, visible, non-system); `secondWitnessAadhar` (text; active, visible, non-system)
- **Second Witness Address Line 1** — `Second_Witness_Address_Line_1__c` (text; active, visible, non-system); `secondWitnessAddressLine1` (longText; active, visible, non-system)
- **Second Witness Address Line 2** — `Second_Witness_Address_Line_2__c` (text; active, visible, non-system); `secondWitnessAddressLine2` (longText; active, visible, non-system)
- **Second Witness Name** — `Second_Witness_Name__c` (text; active, visible, non-system); `secondWitnessName` (text; active, visible, non-system)
- **Site Visit Completed Date** — `Site_Visit_Completed_Date__c` (dateTime; active, visible, non-system); `siteVisitCompletedDate` (dateTime; active, visible, non-system)
- **Son/Daughter/Wife** — `firstApplicantRelationshipName` (text; active, visible, non-system); `secondApplicantRelationshipName` (text; active, visible, non-system); `Son_Daughter_Wife_of__c` (text; active, visible, non-system); `Son_Daughter_Wife_of1__c` (text; active, visible, non-system)
- **Son/Daughter/Wife of (label variants: Son/Daughter/Wife of / Son/Daughter/Wife OF)** — `Son_Daughter_Wife_of_first__c` (text; active, visible, non-system); `Son_Daughter_Wife_Of_Second__c` (text; active, visible, non-system)
- **South By** — `South_By__c` (text; active, visible, non-system); `southBy` (text; active, visible, non-system)
- **State** — `firstApplicantState` (text; active, visible, non-system); `State__c` (text; active, visible, non-system)
- **Swapped By (label variants: Swapped By / Swapped by)** — `Swapped_by__c` (text; active, visible, non-system); `swappedBy` (text; active, visible, non-system)
- **Swapped Date** — `Swapped_Date__c` (date; active, visible, non-system); `swappedDate` (date; active, visible, non-system)
- **Swapped Plot No** — `Swapped_Plot_No__c` (text; active, visible, non-system); `swappedPlotNo` (text; active, visible, non-system)
- **Swapped Reason** — `Swapped_Reason__c` (longText; active, visible, non-system); `swappedReason` (longText; active, visible, non-system)
- **Total Amount** — `GRAND_TOTAL__c` (currency; active, visible, non-system); `totalAmount` (currency; active, visible, non-system)
- **Total Pending** — `Pending__c` (currency; active, visible, non-system); `totalPending` (currency; active, visible, non-system)
- **Unit** — `Plot__c` (text; active, visible, non-system); `unit` (lookup; active, visible, non-system); `UnitPlot__c` (text; active, visible, non-system)
- **Unit Facing Direction** — `Unit_Facing_Direction__c` (text; active, visible, non-system); `unitFacingDirection` (text; active, visible, non-system)
- **Unit Number** — `Unit_Number__c` (text; active, visible, non-system); `Unit_NumberFor__c` (text; active, visible, non-system)
- **Unit Status** — `Unit_Status__c` (text; active, visible, non-system); `unitStatus` (text; active, visible, non-system)
- **Welcome Call DateTime** — `Welcome_Call_DateTime__c` (dateTime; active, visible, non-system); `welcomeCallDateTime` (dateTime; active, visible, non-system)
- **Welcome Call Done By** — `Welcome_Call_Done_By__c` (text; active, visible, non-system); `welcomeCallDoneBy` (text; active, visible, non-system)
- **Welcome Call Notes** — `Welcome_Call_Notes__c` (longText; active, visible, non-system); `welcomeCallNotes` (longText; active, visible, non-system)
- **Welcome Call Sent** — `Welcome_Call_Sent__c` (checkbox; active, visible, non-system); `welcomeCallSent` (checkbox; active, visible, non-system)
- **West By** — `West_By__c` (text; active, visible, non-system); `westBy` (text; active, visible, non-system)

### Lead (Lead) — 25 groups

- **Budget** — `budget` (number; active, visible, non-system); `sf_Budget__c` (text; active, visible, non-system)
- **City** — `city` (text; active, visible, non-system); `sf_City__c` (text; active, visible, non-system)
- **Country** — `country` (text; active, visible, non-system); `sf_Country__c` (text; active, visible, non-system)
- **Created By** — `created_by` (lookup; active, visible, system); `sf_Created_By__c` (text; active, visible, non-system)
- **Created Date** — `created_at` (dateTime; active, visible, system); `createdAt` (dateTime; active, visible, non-system)
- **Date Of Birth (label variants: Date Of Birth / Date of Birth)** — `dateOfBirth` (dateTime; active, visible, non-system); `sf_Date_of_Birth__c` (date; active, visible, non-system)
- **First Campaign** — `firstCampaign` (picklist; active, visible, non-system); `sf_First_Campaign__c` (text; active, visible, non-system)
- **First Sub Source** — `firstSubSource` (text; active, visible, non-system); `sf_First_Sub_Source__c` (text; active, visible, non-system)
- **Industry** — `industry` (picklist; active, visible, non-system); `sf_Industry__c` (text; active, visible, non-system)
- **Last Modified Date** — `sf_Last_Modified_Date__c` (date; active, visible, system); `updated_at` (dateTime; active, visible, system)
- **Last Note** — `sf_Last_Note__c` (richText; active, visible, non-system); `sf_Remark__c` (longText; active, visible, non-system)
- **Last Sub Source** — `lastSubSource` (text; active, visible, non-system); `sf_Last_Sub_Source__c` (text; active, visible, non-system)
- **Lead Record Type** — `sf_Lead_Record_Type__c` (text; active, visible, system); `sf_RecordTypeId` (text; active, visible, non-system)
- **Lead Source** — `sf_Lead_source__c` (text; active, visible, non-system); `source` (picklist; active, visible, non-system)
- **Lead Status** — `sf_Lead_Status__c` (text; active, visible, non-system); `status` (picklist; active, visible, non-system)
- **Lead Sub Source** — `leadSubSource` (text; active, visible, non-system); `sf_Lead_Sub_Source__c` (text; active, visible, system)
- **Maximum Budget** — `sf_Maximum_Budget__c` (currency; active, visible, non-system); `svc_maximum_budget` (picklist; active, visible, non-system)
- **Maximum Investment(in Lakhs)** — `sf_Maximum_Investment_in_Lakhs__c` (text; active, visible, non-system); `sf_Maximum_Investment_in_Lakhs1__c` (text; active, visible, non-system)
- **Notes** — `notes` (text; active, visible, non-system); `sf_Comments__c` (longText; active, visible, non-system); `sf_Notes__c` (longText; active, visible, non-system)
- **Occupation** — `occupation` (text; active, visible, non-system); `sf_Occupation__c` (text; active, visible, non-system)
- **Owner** — `owner` (lookup; active, visible, system); `ownerName` (text; active, visible, non-system)
- **Preferred Location (label variants: Preferred Location / Preferred location)** — `preferredLocation` (text; active, visible, non-system); `sf_Preferred_location__c` (text; active, visible, non-system)
- **Property Type** — `propertyType` (text; active, visible, non-system); `svc_property_type` (multiPicklist; active, visible, non-system)
- **Secondary Country Code** — `secondaryCountryCode` (text; active, visible, non-system); `sf_Secondary_Country_Code__c` (text; active, visible, non-system)
- **Secondary Phone** — `mobile` (phone; active, visible, non-system); `secondaryPhone` (text; active, visible, non-system)

### Round Robin (RRQueue) — 1 groups

- **Type** — `category` (multiPicklist; active, visible, non-system); `type` (text; active, visible, non-system)

### Round Robin Member (RRQueueMember) — 1 groups

- **Last Assigned Time** — `lastAssignedAt` (dateTime; active, visible, non-system); `lastAssignedTime` (number; active, visible, non-system)

### Site Visit (SiteVisit) — 2 groups

- **Awaited SiteVisit** — `sf_Awaited_SiteVisit__c` (boolean; active, visible, non-system); `sf_Awaited_SiteVisit1__c` (boolean; active, visible, system)
- **Transport Arrangement** — `schedule_transport` (picklist; active, visible, non-system); `sf_Transport_Arrangement__c` (text; active, visible, non-system)

### Unit (Unit) — 1 groups

- **Opportunity** — `Bookingdate__c` (lookup; active, visible, non-system); `Opportunity__c` (lookup; active, visible, non-system)

## Internal field-name collisions

These names collide after case-insensitive normalization; the exact spellings differ.

- **Booking (Booking)** — `Land_Owner_2__c` (number; active, visible, non-system) [label: Land Owner 2]; `land_Owner_2__c` (number; active, visible, non-system) [label: Land Owner 2]

No exact duplicate internal names were returned. The database also enforces a unique field name within each object.


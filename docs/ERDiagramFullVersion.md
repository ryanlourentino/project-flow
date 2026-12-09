```mermaid
erDiagram
    %% ==========================================
    %% Centralized User Management
    %% ==========================================
    Users {
        int user_id PK "MVP - Central User ID"
        string source_company_id "MVP - Source Company ID"
        string username "MVP - Username"
        string company_name "MVP - Company Name"
        string email "MVP - Email Address"
        string password "MVP - Password"
        string phone "MVP - Phone Number"
        string address "MVP - Company Address"
        string description "MVP - Company Description (About)"
        string account_type "MVP - Contractor/Supplier/Rental/Admin/SiteEngineer"
    }

    %% ==========================================
    %% Role-Specific Entities & Third-Parties
    %% ==========================================
    Contractors {
        int contractor_id PK "MVP - Contractor ID"
        int user_id FK "Links to Users"
        string role "MVP - Role (Procurement/SiteEngineer/Project Manager)"
    }

    Suppliers {
        int supplier_id PK "MVP - Supplier ID"
        int user_id FK "Links to Users"
        string iso_certification "MVP - ISO Certificate Info"
        string verification_status "MVP - Pending/Approved/Rejected"
        string review_note "MVP - Admin's Reason (e.g. why Rejected)"
    }

    EquipmentRentals {
        int rental_partner_id PK "MVP - Rental Partner ID"
        int user_id FK "Links to Users"
    }

    SiteEngineers {
        int site_engineer_id PK "MVP - Site Engineer ID"
        int user_id FK "Links to Users (the login)"
        int contractor_id FK "MVP - Works For (the Contractor's company)"
        string full_name "MVP - Person's Name"
        datetime created_at "MVP - Signed Up On"
    }

    Couriers {
        int courier_id PK "ADV - Courier ID"
        string company_name "ADV - Company Name"
        string service_type "ADV - Standard/Hot-Shot Express"
    }

    %% ==========================================
    %% Catalogs & Inventory
    %% ==========================================
    Categories {
        int category_id PK "MVP - Category ID"
        string category_name "MVP - Category Name"
        string description "MVP - Short Description"
    }

    Items {
        int item_id PK "MVP - Item ID"
        string source_material_id "MVP - Source Material ID (NULL if added by a seller)"
        int category_id FK "MVP - Item Category"
        int listed_by FK "MVP - Added By Seller (NULL = source data)"
        string item_name "MVP - Item Name"
        string unit "MVP - Unit (kg/Piece/Hour/Day/...)"
        float avg_price "MVP - Average Market Price (NULL if unknown)"
        boolean is_rentable "MVP - For Rent (true) or For Sale (false)"
        boolean is_reviewed "MVP - Checked by the Admin (false = New)"
    }

    %% ==========================================
    %% Marketplace (web app, Assignment #4)
    %% ==========================================
    Listings {
        int listing_id PK "MVP - Listing ID"
        int item_id FK "MVP - Catalog Item Offered"
        int seller_id FK "MVP - Supplier/Rental Partner (Users)"
        float price "MVP - Seller's Price per Unit"
        int stock "MVP - Units in Stock"
        int min_order "MVP - Minimum Order Quantity"
        int lead_days "MVP - Days Until Delivery"
        string description "MVP - Seller's Description"
        date created_at "MVP - Listed On"
    }

    CartItems {
        int cart_item_id PK "MVP - Cart Line ID"
        int buyer_id FK "MVP - Contractor (Users)"
        int listing_id FK "MVP - Offer in the Cart"
        int quantity "MVP - Quantity to Order (Rentals: Machines)"
        date rent_start "MVP - Rental Start Date"
        date rent_end "MVP - Rental End Date (Included)"
        date added_at "MVP - Added On"
    }

    FavoriteSellers {
        int favorite_id PK "MVP - Unique ID"
        int contractor_id FK "MVP - Saved By"
        int seller_id FK "MVP - Saved Supplier/Rental Partner (Users)"
        string note "MVP - Contractor's Private Note"
        datetime added_at "MVP - Saved On"
    }

    %% ==========================================
    %% Project Management & AI Scheduling
    %% ==========================================
    Projects {
        int proj_id PK "MVP - Project ID"
        int contractor_id FK "MVP - Managed By"
        string proj_name "MVP - Project Name"
        string proj_address "MVP - Project Address"
        string proj_phase "MVP - Project Phase"
    }

    ProjectMembers {
        int member_id PK "MVP - Unique ID"
        int proj_id FK "MVP - Works on Project"
        int user_id FK "MVP - Site Engineer Login (NULL = no login)"
        string member_name "MVP - Person's Name"
        string member_role "MVP - Project manager/Site engineer/Foreman/Safety officer/Procurement/Other"
        string phone "MVP - Phone (optional)"
        string email "MVP - Email (optional)"
        datetime added_at "MVP - Added On"
        string invite_hash "MVP - SHA-256 of the One-Time Invitation Code"
        datetime invite_expires "MVP - Code Works Until (7 days)"
    }

    ProjectDocumentation {
        int doc_id PK "MVP - Unique Document ID"
        int proj_id FK "MVP - Links to Project"
        int order_id FK "MVP - Order It Belongs To (optional)"
        string doc_type "MVP - Delivery receipt/Bill/QA checklist/Site photo/Other"
        string title "MVP - Short Title"
        string doc_url "MVP - Stored File (private, sent only to the owner)"
        string file_name "MVP - Original File Name"
        string mime_type "MVP - PDF/JPG/PNG/WEBP"
        int file_size "MVP - Size in Bytes"
        datetime uploaded_at "MVP - Uploaded On"
        int uploaded_by FK "MVP - Uploaded By (a Site Engineer; NULL = the Contractor)"
    }

    MasterSchedules {
        int schedule_id PK "ADV - Digital Schedule ID"
        int proj_id FK "ADV - Links to Project"
        string schedule_data "ADV - Primavera/Project File Data"
    }

    AI_ProcurementAlerts {
        int alert_id PK "ADV - Alert ID"
        int schedule_id FK "ADV - Links to Master Schedule"
        int item_id FK "ADV - Flagged Long-Lead Item"
        date recommended_order_date "ADV - AI Calculated Lead Time"
    }

    %% ==========================================
    %% Transactions, Logistics, and AI Reminders
    %% ==========================================
    PurchaseOrders {
        int order_id PK "MVP - Unique Order ID"
        string source_transaction_id "MVP - Source Transaction ID"
        int contractor_id FK "MVP - Placed By"
        int seller_id FK "MVP - Received By Supplier/Rental Partner (NULL = source data)"
        int proj_id FK "MVP - For Project"
        string delivery_address "MVP - Project Site Address When Ordered"
        date order_date "MVP - Date Placed"
        datetime ordered_at "MVP - Date and Time Placed"
        datetime answered_at "MVP - When the Seller Answered"
        string order_status "MVP - Pending/Accepted/Dispatched/Delivered/On site/Returned/Declined/Cancelled"
        float total_value "MVP - Order Value for Commission"
        string note "MVP - Contractor's Note to the Seller"
        string seller_note "MVP - Seller's Message to the Contractor"
        date planned_date "MVP - Delivery Date Planned by the Seller"
    }

    ReminderRules {
        int rule_id PK "MVP - Unique ID"
        string trigger_pattern "MVP - Bought Product Name Pattern (LIKE)"
        int trigger_category_id FK "MVP - Only in This Category (optional)"
        string suggest_pattern "MVP - Suggested Product Name Pattern (LIKE)"
        int suggest_category_id FK "MVP - Suggested From This Category (optional)"
        string reason "MVP - Why (shown to the Contractor)"
        boolean is_active "MVP - Rule Switched On"
    }

    Ratings {
        int rating_id PK "MVP - Unique ID"
        int order_id FK "MVP - Rated Order (one rating per order)"
        int seller_id FK "MVP - Rated Supplier/Rental Partner"
        int contractor_id FK "MVP - Rated By"
        int stars "MVP - 1 to 5 Stars"
        string comment "MVP - Optional Comment"
        datetime created_at "MVP - Rated On"
        datetime updated_at "MVP - Changed On"
    }

    RentalExtensions {
        int extension_id PK "MVP - Unique ID"
        int order_id FK "MVP - Order (with item_id: the rental line)"
        int item_id FK "MVP - Rented Machine (with order_id: the rental line)"
        date old_end "MVP - End Date Before"
        date new_end "MVP - End Date Asked For"
        float extra_value "MVP - Price of the Extra Days"
        string status "MVP - Pending/Accepted/Declined"
        string decline_reason "MVP - Why the Rental Partner Declined"
        datetime requested_at "MVP - Asked On"
        datetime answered_at "MVP - Answered On"
    }

    OrderItems {
        int order_id PK, FK "MVP - Links to Order"
        int item_id PK, FK "MVP - Links to Item"
        int listing_id FK "MVP - Offer the Line Came From"
        int quantity "MVP - Quantity (Rentals: Number of Machines)"
        float unit_price "MVP - Price Per Unit When Ordered"
        float discount_rate "MVP - Discount Percentage"
        string line_status "MVP - Pending/Accepted/Declined (Partial Accept)"
        string decline_reason "MVP - Why the Seller Declined the Line"
        date rent_start "MVP - Rental Start Date"
        date rent_end "MVP - Rental End Date (Included)"
    }

    AI_AuxiliaryRecommendations {
        int rec_id PK "ADV - Recommendation ID"
        int order_id FK "ADV - Triggering Order"
        int suggested_item_id FK "ADV - Suggested Accessory"
        string context_reason "ADV - AI Context (e.g. Marine Grade)"
    }

    Deliveries {
        int delivery_id PK "ADV - Delivery ID"
        int order_id FK "ADV - Links to Order"
        int courier_id FK "ADV - Fulfilled By"
        string delivery_tier "ADV - Standard vs Hot-Shot"
        string live_gps_status "ADV - Real-time Location Tracking"
    }
    
    %% ==========================================
    %% Notifications
    %% ==========================================
    BimModels {
        int model_id PK "MVP - Unique ID"
        int proj_id FK "MVP - Model of Project"
        string title "MVP - Short Title"
        string discipline "MVP - Architecture/Structure/MEP/Other"
        string file_url "MVP - Stored File (private)"
        string file_name "MVP - Original File Name"
        int file_size "MVP - Size in Bytes (max 100 MB)"
        string file_format "MVP - IFC/RVT/NWD/NWC"
        int uploaded_by FK "MVP - Uploaded By"
        datetime uploaded_at "MVP - Uploaded On"
        string ifc_schema "MVP - IFC Version Read (e.g. IFC4)"
        string ifc_project_name "MVP - Project Name in the Model"
        int storey_count "MVP - Storeys in the Model"
        datetime read_at "MVP - Quantities Read On"
        string read_error "MVP - Why It Could Not Be Read"
    }

    BimQuantities {
        int model_id PK, FK "MVP - Links to Model"
        string element_group PK "MVP - Walls/Slabs/Columns/Beams/..."
        int element_count "MVP - How Many"
        float volume_m3 "MVP - Total Volume (m3)"
        float area_m2 "MVP - Total Area (m2)"
        float length_m "MVP - Total Length (m)"
    }

    Notifications {
        int notification_id PK "MVP - Notification ID"
        int user_id FK "MVP - Recipient"
        int order_id FK "MVP - Related Order"
        string message "MVP - Notification Content"
        boolean is_read "MVP - Read Status"
        date created_at "MVP - Time Sent"
    }

    %% ==========================================
    %% Entity Relationships
    %% ==========================================
    Users ||--o| Contractors : "is a"
    Users ||--o| Suppliers : "is a"
    Users ||--o| EquipmentRentals : "is a"

    Contractors ||--o{ Projects : "manages (MVP)"
    Contractors ||--o{ PurchaseOrders : "places (MVP)"
    
    Projects ||--o{ ProjectDocumentation : "stores OCR/QA docs (MVP)"
    Projects ||--o{ ProjectMembers : "has site team (MVP)"
    Users ||--o| SiteEngineers : "is a"
    Contractors ||--o{ SiteEngineers : "employs (MVP)"
    Users |o--o{ ProjectMembers : "logs in as (MVP)"
    Users |o--o{ ProjectDocumentation : "uploads (MVP)"
    Projects ||--o{ BimModels : "has BIM models (MVP)"
    BimModels ||--o{ BimQuantities : "quantities read (MVP)"
    Users |o--o{ BimModels : "uploads (MVP)"
    PurchaseOrders |o--o{ ProjectDocumentation : "has receipts (MVP)"
    Projects ||--o| MasterSchedules : "tracked by (ADV)"
    Projects ||--o{ PurchaseOrders : "requires (MVP)"

    MasterSchedules ||--o{ AI_ProcurementAlerts : "generates (ADV)"
    Items ||--o{ AI_ProcurementAlerts : "flagged as long-lead (ADV)"

    Categories ||--o{ Items : "categorizes (MVP)"
    Users ||--o{ Items : "lists inventory (MVP)"
    Items ||--o{ Listings : "offered as (MVP)"
    Users ||--o{ Listings : "sells (MVP)"
    Users ||--o{ CartItems : "keeps in cart (MVP)"
    Listings ||--o{ CartItems : "added to cart (MVP)"
    Users ||--o{ PurchaseOrders : "receives orders (MVP)"
    Listings |o--o{ OrderItems : "ordered as (MVP)"
    OrderItems ||--o{ RentalExtensions : "extended by (MVP)"
    PurchaseOrders ||--o| Ratings : "rated by (MVP)"
    Categories |o--o{ ReminderRules : "triggers / suggests (MVP)"
    Users ||--o{ Ratings : "receives ratings (MVP)"
    Contractors ||--o{ Ratings : "gives ratings (MVP)"
    Contractors ||--o{ FavoriteSellers : "saves sellers (MVP)"
    Users ||--o{ FavoriteSellers : "saved as favorite (MVP)"

    PurchaseOrders ||--o{ OrderItems : "contains (MVP)"
    
    PurchaseOrders ||--o{ AI_AuxiliaryRecommendations : "triggers (ADV)"
    Items ||--o{ AI_AuxiliaryRecommendations : "suggests (ADV)"

    Items ||--o{ OrderItems : "ordered as (MVP)"

    PurchaseOrders ||--o| Deliveries : "shipped via (ADV)"
    Couriers ||--o{ Deliveries : "fulfills (ADV)"

    Users ||--o{ Notifications : "receives (MVP)"
    PurchaseOrders ||--o{ Notifications : "triggers (MVP)"
```

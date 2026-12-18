# DataStraw Smart Roster Management System

A deterministic, constraint-based **Smart Workforce & Roster Management System** built for D2C operations teams managing multiple brands, operational pods, and heterogeneous service processes (Customer Support, Abandoned Cart Conversions, Retention, and Non-Delivery Report management).

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide React, React Router v7, Recharts
- **Scheduling Engine:** Pure TypeScript deterministic constraint-based engine (`src/engine/`), 100% decoupled from React and tested via Vitest
- **Database & Persistence:** PostgreSQL / Supabase schema (`supabase/migrations/001_initial_schema.sql`) with automatic local persistent demo adapter (`localStorage`) fallback when Supabase credentials are not supplied
- **Deployment Target:** Vercel (`vercel.json` SPA rewrites included)

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Optional: configure Supabase credentials (falls back to persistent local demo mode if omitted)
cp .env.example .env

# 3. Run unit tests for the scheduling engine
npm test

# 4. Run development server
npm run dev

# 5. Build production bundle
npm run build
```

### Database Setup (Supabase / PostgreSQL)

1. Create a new Supabase project.
2. Run the SQL migration in [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql) in the Supabase SQL Editor to provision all 14 normalized tables (`pods`, `employees`, `brands`, `processes`, `employee_brand_assignments`, `employee_process_assignments`, `brand_process_rules`, `employee_availability`, `leaves`, `public_holidays`, `roster_periods`, `roster_assignments`, `scheduling_conflicts`, `roster_change_logs`), foreign keys, indexes, and `updated_at` triggers.
3. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to `.env` (or Vercel Project Environment Variables).

### Express + PostgreSQL Backend & AWS Staging Deployment

For full-stack deployment with the Express + TypeScript backend (`server/`), RBAC authentication, optimistic concurrency (`supabase/migrations/002_backend_auth_and_versioning.sql`), seed/verification scripts, two-stage Nginx HTTPS, systemd, and least-privilege PostgreSQL roles, see [`deploy/README.md`](deploy/README.md) and [`server/.env.example`](server/.env.example).

---

## Sample Dataset & Operational Assumptions

- **32 Employees** across **4 Operational Pods** (Pod Alpha: Beauty & Care, Pod Beta: Apparel & Lifestyle, Pod Gamma: Health & Wellness, Pod Delta: Home, Tech & Accessories), each led by a designated Pod Lead.
- **15 D2C Brands** enforcing the **80 / 20 staffing model**:
  - **12 Single-Resource Brands (80%):** One dedicated specialist handles all configured processes (including Neha Gupta managing two brands, Saffron & Silk and SoleStride Footwear, to demonstrate multi-brand cascade risk).
  - **3 Multi-Resource Brands (20%):** LuxeStrand Haircare, Verve Activewear, and PeakFuel Supplements have 2–3 primary specialists assigned across separate and shared processes (including 2-seat 365-day Customer Support).
- **4 Operational Processes:** `CS` (Customer Support), `ACC` (Abandoned Cart Conversions), `RET` (Retention), and `NDR` (Non-Delivery Report).
- **3 Operating Calendars:**
  - `365_DAYS`: Operates Monday–Sunday including Public Holidays.
  - `DAILY_EXCL_HOLIDAYS`: Operates Monday–Sunday excluding Public Holidays.
  - `MON_SAT_EXCL_HOLIDAYS`: Operates Monday–Saturday with Sundays and Public Holidays off.
- **Built-in Conflict & Demo Scenarios (December 2026):**
  - *UrbanLoom Studio (`brand-07`):* Approved leave for Arjun Kapoor (`2026-12-19`–`2026-12-20`) + 365-day CS triggers immediate critical coverage alerts.
  - *PeakFuel Supplements (`brand-13`):* `ACC` requires 2 seats while only 1 primary specialist is assigned, demonstrating `insufficient_staffing`.
  - *AuraSkin Botanics (`brand-01`) & Rahul Sharma (`emp-002`):* Starts cleanly covered in the initial roster, with a **Pending Leave** (`2026-12-22`–`2026-12-23`) ready for live post-generation approval and impact resolution.

---

## Architecture & Design Decisions (Assessment Q&A)

### 1. How did you model employees, brands, processes, pods, and their relationships?
The domain uses a normalized relational model separating organizational units, client accounts, capabilities, and scheduling rules:
- **Pods (`pods`)** group employees and brands under a `lead_employee_id`.
- **Employees (`employees`)** hold HR status, `preferred_weekly_off` (0–6), `public_holiday_available`, `restricted_days_of_week`, and `comp_off_balance`.
- **Brands (`brands`)** and **Processes (`processes`)** are joined via **`brand_process_rules`**, which decouples *what* processes a brand runs from *when* they operate (`operating_calendar`) and *how many* staff are needed (`min_daily_staffing`).
- **Assignments** use two many-to-many tables: `employee_brand_assignments` (`role_type`: `dedicated | shared | backup`) and `employee_process_assignments` (supporting both general skills `brand_id = NULL` and brand-specific process ownership `brand_id = <brand>`).

### 2. How does your system generate a roster and determine whether it satisfies the required constraints?
`generateMonthlyRoster` (`src/engine/scheduler.ts`) runs a deterministic 4-phase pipeline:
1. **Calendar & Hard Constraint Indexing:** Expands every date in the selected month, evaluates approved leaves, comp-offs, restricted days, and holiday eligibility.
2. **Constraint-Aware Weekly Off Allocation:** Evaluates 7-day week buckets per employee. It checks whether taking a candidate day off keeps every assigned brand-process above `minDailyStaffing` using remaining available peers. Safe preferred weekly offs are honored; if a preferred off threatens client coverage, mandatory coverage takes priority and shifts the off to a safe day (or logs a low-severity preference override).
3. **Greedy Load-Balanced Slot Allocation:** For each operating brand-process on each date, eligible available employees are sorted deterministically (`dedicated` > `shared` > `backup`, fewest same-day allocations, fewest month-to-date workdays, `employeeCode`).
4. **Independent Validation (`validateRosterPeriod`):** Inspects every employee-day and every operating brand-process cell against mandatory rules, emitting structured `SchedulingConflict` objects with root-cause descriptions and ranked replacement candidates.

### 3. How did you handle the difference between single-resource brands and brands with multiple employees?
- **Single-Resource Brands:** The dedicated owner handles all configured processes for that brand on working days. If their brand operates `MON_SAT_EXCL_HOLIDAYS`, Sunday aligns naturally as their weekly off with zero conflicts. If their brand operates 7 days without a backup, the validator detects the exact uncovered off-day and recommends a cross-trained pod floater.
- **Multi-Resource Brands:** `employee_process_assignments` scopes specialists to specific processes on that brand (e.g., CS vs. ACC vs. NDR), while multi-seat rules (`minDailyStaffing: 2`) stagger peers' weekly offs across different weekdays so coverage never drops below minimum staffing.

### 4. What happens when an employee manages all processes for a brand but is unavailable on a required working day?
When an owner like **Rahul Sharma** (AuraSkin Botanics) has an approved leave or unavailability on an operating day:
1. `approveLeaveAndRevalidate` updates **only** Rahul's assignments on the leave dates (leaving the rest of the company roster untouched).
2. `validateRosterPeriod` immediately detects `no_available_employee` (Critical) for every operating process on AuraSkin Botanics (`CS`, `ACC`, `NDR`) on those dates.
3. `recommendReplacementEmployees` ranks available, process-qualified pod backups (e.g., Pod Alpha floater Siddharth Verma) and lets the manager assign replacement coverage across all affected processes in one click.

### 5. How does your system handle conflicting requirements or insufficient staffing?
The engine never fabricates a valid roster or silently leaves gaps hidden:
- **Mandatory vs. Preference Conflict:** If two peers want Tuesday off on a 365-day process, mandatory coverage overrides the second employee's preference, shifts their off to a safe day, and logs a `preference_violated` (`low`) notice.
- **Unsatisfiable Hard Constraints:** If `actual < required` (e.g., PeakFuel ACC needing 2 staff with only 1 assigned, or an employee on approved leave with no backup), the validator emits `insufficient_staffing` (`high`) or `no_available_employee` (`critical`) with exact root-cause context and candidate suggestions.

### 6. Which parts of the process did you automate, and which did you leave under human control? Why?
- **Automated:** Monthly calendar expansion, leave/holiday filtering, fair weekly-off staggering, deterministic daily shift allocation, conflict detection, root-cause diagnostics, and ranked backup scoring.
- **Human-Controlled:** Approving or rejecting leave requests, overriding individual cells, choosing which backup employee covers a critical gap, modifying client SLA rules, and publishing the final roster. Leaving approvals and exception resolution with the Operations Manager ensures accountability for client SLAs and employee fairness.

### 7. If the company doubled its team and brand count, what would you change about your solution?
1. Move roster generation and validation to a background **Supabase Edge Function / Postgres RPC** so computations don't block the browser main thread on 100+ employees × 31 days.
2. Replace greedy allocation with an **ILP / CP-SAT solver** (e.g. OR-Tools microservice) to optimize global multi-objective fairness (weekend equity, consecutive shift balance, cross-brand context switching) across larger constraint graphs.
3. Add **virtualized table rendering** (`@tanstack/react-virtual`) on the Company-wide roster matrix and paginate audit logs.

### 8. If you had one additional week to work on this, what would you improve first?
1. **Shift & Time-Window Modeling:** Support intra-day shifts (Morning/Afternoon/Night) and timezone overlap windows per D2C brand.
2. **Swap & Comp-Off Workflow:** Let employees propose peer shift swaps and automatically credit `comp_off_balance` when someone covers a public holiday.
3. **Full Relational Supabase Sync + Auth/RBAC:** Role-based views where Pod Leads can edit only their pod while Ops Admins manage company-wide publication.

---

## 3–5 Minute Demo Walkthrough Script

1. **Overview Dashboard (`/`):** Show live KPIs derived from the generated December 2026 schedule (32 employees, 15 brands, 4 pods, coverage %, daily headcount chart, and critical alert summary).
2. **Brands & Employees (`/brands`, `/employees`):** Show the 80/20 distribution (12 single-resource vs. 3 multi-resource brands), edit a brand's process assignments, and inspect an employee's monthly schedule.
3. **Working Rules (`/rules`):** Contrast `365_DAYS` (LuxeStrand CS), `DAILY_EXCL_HOLIDAYS` (KayaPure CS), and `MON_SAT_EXCL_HOLIDAYS` (AuraSkin CS/ACC/NDR), plus the Dec 25 Christmas Day holiday rule.
4. **Roster Management (`/roster`):** Switch across all **5 roster views** (Company-wide, Pod-wise, Brand-wise, Process-wise, Employee-wise), inspect color-coded cells, and export CSV.
5. **Post-Generation Leave Impact (`/leaves` & `/conflicts`):** Click **Demo: Approve Rahul's Leave (Dec 22–23)** (or approve in Leave Management) → watch the system preserve unrelated schedules, flag AuraSkin Botanics' 6 uncovered slots, and resolve them via the recommended Pod Alpha backup in one click.

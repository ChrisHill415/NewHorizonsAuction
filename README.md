# Local Setup

### 1. Clone the repository

```bash
git clone https://github.com/ChrisHill415/NewHorizonsAuction.git
cd NewHorizonsAuction
```

### 2. Install dependencies

```bash
npm install
```

### 3. Create environment variables

Copy `.env.example` to `.env.local` in the root of the project and fill in the shared Supabase project's values:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your_supabase_publishable_key
ADMIN_ITEM_CREATION_ENABLED=false
```

Use the project URL (not its `/rest/v1` endpoint) and publishable key from
Supabase project settings. The app normalizes an existing URL ending in
`/rest/v1` for compatibility.

### 4. Run the development server

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

### 5. Before starting new work

Keep current feature work on its branch. For a new task, after saving or committing existing changes, update your local `main` branch:

```bash
git checkout main
git pull origin main
```

Then create a new branch:

```bash
git checkout -b feature/your-feature-name
```

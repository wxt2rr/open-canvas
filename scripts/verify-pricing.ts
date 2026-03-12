
const API_URL = 'http://localhost:8000';
const ADMIN_TOKEN = 'admin-secret-123';

async function test() {
    console.log('--- Verifying Pricing Config & Language Support ---');

    // 1. Login
    const loginRes = await fetch(`${API_URL}/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: ADMIN_TOKEN })
    });
    const { token } = await loginRes.json() as any;
    if (!token) throw new Error('Login failed');

    // 2. Create a new pricing rule with config including languages
    console.log('Creating rule with language config...');
    const createRes = await fetch(`${API_URL}/billing/pricing`, {
        method: 'POST',
        headers: { 
            'Content-Type': 'application/json',
            'x-token': token
        },
        body: JSON.stringify({ 
            model_name: 'test-lang-model', 
            task_type: 'generate_image', 
            cost: 5, 
            description: 'Test Model',
            config: {
                max_quantity: 2,
                supported_sizes: ['1024x1024'],
                supported_languages: ['en', 'zh', 'jp'] 
            }
        })
    });
    const createData = await createRes.json() as any;
    console.log('Create Result:', createData);
    if (!createData.success) throw new Error('Create failed');

    // 3. Verify it was saved correctly
    console.log('Fetching rules...');
    const listRes = await fetch(`${API_URL}/billing/pricing`);
    const rules = await listRes.json() as any[];
    const rule = rules.find(r => r.id === createData.id);
    
    if (!rule) throw new Error('Rule not found');
    console.log('Fetched Rule Config:', rule.config);
    
    const config = JSON.parse(rule.config);
    if (!config.supported_languages || !config.supported_languages.includes('zh')) {
        throw new Error('Language config not saved correctly');
    }
    console.log('Language config verified:', config.supported_languages);

    console.log('--- Verification Successful ---');
}

test().catch(e => {
    console.error(e);
    process.exit(1);
});

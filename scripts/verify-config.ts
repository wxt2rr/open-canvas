
import fetch from 'node-fetch';

const API_URL = 'http://localhost:8000';
const ADMIN_TOKEN = 'admin-secret-123';

async function main() {
    console.log('--- Starting Configuration Flow Verification ---');

    // 1. Login to Admin to get token
    console.log('1. Logging in as Admin...');
    const loginRes = await fetch(`${API_URL}/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: ADMIN_TOKEN })
    });
    
    if (!loginRes.ok) throw new Error(`Login failed: ${loginRes.status}`);
    const { token } = await loginRes.json();
    console.log('   Token obtained.');

    // 2. Create a new Pricing Rule with Technical Config
    console.log('2. Creating new Model Config via Pricing API...');
    const modelKey = `test-model-${Date.now()}`;
    const ruleRes = await fetch(`${API_URL}/billing/pricing`, {
        method: 'POST',
        headers: { 
            'Content-Type': 'application/json',
            'x-token': token
        },
        body: JSON.stringify({
            model_name: 'Test Config Model',
            task_type: 'generate_video', // implies video type
            cost: 50,
            description: 'Created by verification script',
            config: {
                max_quantity: 1,
                supported_sizes: ['1280x720'],
                supported_languages: ['en', 'zh'],
                // Technical Config
                model_key: modelKey,
                provider: 'openai', // Use a known provider
                api_model_name: 'dall-e-3', // Just for test
                api_config: {
                    base_url: 'http://test-api.com'
                }
            }
        })
    });

    if (!ruleRes.ok) throw new Error(`Create rule failed: ${ruleRes.status} ${await ruleRes.text()}`);
    console.log(`   Rule created for model_key: ${modelKey}`);

    // 3. Restart Agent? 
    // The agent loads models at startup. It does NOT poll.
    // So the new model won't be visible until Agent restarts.
    // This is a known limitation of the current "Simple" implementation.
    // For verification, I can just check if the rule exists in Backend, 
    // and manually verify that if I WERE to restart Agent, it would pick it up.
    // OR, I can add a /refresh endpoint to Agent.
    
    // For now, let's just check if the backend serves it correctly at /billing/pricing
    console.log('3. Verifying Backend serves the config...');
    const pricingRes = await fetch(`${API_URL}/billing/pricing`);
    const rules = await pricingRes.json();
    const targetRule = rules.find(r => {
        const c = JSON.parse(r.config || '{}');
        return c.model_key === modelKey;
    });
    
    if (!targetRule) throw new Error('New rule not found in /billing/pricing');
    const config = JSON.parse(targetRule.config);
    if (config.provider !== 'openai' || config.api_config.base_url !== 'http://test-api.com') {
        throw new Error('Config mismatch');
    }
    console.log('   Backend config verified.');

    console.log('--- Verification Successful (Note: Agent restart required to apply changes) ---');
}

main().catch(e => {
    console.error('Verification Failed:', e);
    process.exit(1);
});

#!/bin/bash
# Temporary script to add MCP server to Claude Code with XSUAA token
# Token expires in 1 hour — rerun this script to refresh

XSUAA_URL="https://ai-dev-uat-1og4vkih.authentication.us10.hana.ondemand.com/oauth/token"
CLIENT_ID="sb-meli-mcp-bsm-v2-MCP!t388341"
CLIENT_SECRET='910bf8fc-2f8b-400b-a5d5-d1877fbb5e74$uUNwfoI1jsBSkmjw0U8S-XRIypI3Epd25xMFTWG4XnI='
MCP_URL="https://mercado-libre-s-r-l--ai-dev-uat-1og4vkih-mcp-meli-mcp-s3e0cf2b2.cfapps.us10-001.hana.ondemand.com/mcp"

echo "Requesting XSUAA token..."

RESPONSE=$(curl -s -X POST "$XSUAA_URL" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -u "$CLIENT_ID:$CLIENT_SECRET" \
  -d "grant_type=client_credentials")

TOKEN=$(echo "$RESPONSE" | node -e "
  let data = '';
  process.stdin.on('data', chunk => data += chunk);
  process.stdin.on('end', () => {
    try {
      const json = JSON.parse(data);
      if (json.access_token) {
        console.log(json.access_token);
      } else {
        console.error('Error:', JSON.stringify(json, null, 2));
        process.exit(1);
      }
    } catch (e) {
      console.error('Failed to parse response:', data);
      process.exit(1);
    }
  });
")

if [ -z "$TOKEN" ]; then
  echo "Failed to get token. Response:"
  echo "$RESPONSE"
  exit 1
fi

echo "Token obtained (expires in 1 hour)"
echo ""

# Remove existing entry if present
claude mcp remove meli-bankstatement 2>/dev/null

# Add with fresh token
claude mcp add meli-bankstatement --transport http \
  "$MCP_URL" \
  --header "Authorization: Bearer $TOKEN"

echo ""
echo "Done. Run 'claude mcp list' to verify."

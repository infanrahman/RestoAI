import { OAuth2Client } from 'google-auth-library';
import http from 'http';
import url from 'url';
import fs from 'fs';
import { app, shell } from 'electron';
import path from 'path';

const SCOPES = ['https://www.googleapis.com/auth/drive.file'];
const TOKEN_PATH = path.join(app.getPath('userData'), 'google-drive-token.json');
const CONFIG_PATH = path.join(app.getPath('userData'), 'google-drive-config.json');

// DEFAULT DEVELOPER CREDENTIALS (Fallback)
const DEFAULT_CLIENT_ID = 'YOUR_DEFAULT_CLIENT_ID';
const DEFAULT_CLIENT_SECRET = 'YOUR_DEFAULT_CLIENT_SECRET';
const DEFAULT_REDIRECT_URI = 'http://localhost:3000/oauth2callback';

interface GoogleDriveConfig {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
}

export class GoogleDriveService {
    private oAuth2Client: OAuth2Client | null = null;
    private config: GoogleDriveConfig | null = null;

    constructor() {
        this.loadConfig();
    }

    private loadConfig() {
        try {
            // 1. Try to load Custom Config (Admin UI)
            if (fs.existsSync(CONFIG_PATH)) {
                this.config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
            }

            // 2. Fallback to Defaults if no config or fields are missing
            if (!this.config || !this.config.clientId) {
                console.log('Using Default Google Drive Credentials');
                this.config = {
                    clientId: DEFAULT_CLIENT_ID,
                    clientSecret: DEFAULT_CLIENT_SECRET,
                    redirectUri: DEFAULT_REDIRECT_URI
                };
            }

            if (this.config) {
                this.oAuth2Client = new OAuth2Client(
                    this.config.clientId,
                    this.config.clientSecret,
                    this.config.redirectUri
                );
            }
        } catch (error) {
            console.error('Failed to load Google Drive config:', error);
        }
    }

    saveConfig(config: GoogleDriveConfig) {
        this.config = config;
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(config));
        this.oAuth2Client = new OAuth2Client(
            config.clientId,
            config.clientSecret,
            config.redirectUri
        );
    }

    getConfig() {
        return this.config;
    }

    /**
     * Start the OAuth2 flow.
     * Open browser -> User logs in -> Callback -> Code -> Token.
     */
    async authenticate(): Promise<boolean> {
        if (!this.oAuth2Client || !this.config) {
            throw new Error("Google Drive credentials not configured.");
        }

        return new Promise((resolve, reject) => {
            // 1. Create a temporary local server to listen for the callback
            const server = http.createServer(async (req, res) => {
                try {
                    const reqUrl = req.url || '';
                    if (reqUrl.includes('/oauth2callback')) {
                        const qs = new url.URL(reqUrl, 'http://localhost').searchParams;
                        const code = qs.get('code');

                        res.end('Authentication successful! You can close this window now.');
                        server.close();

                        if (code) {
                            // 2. Exchange code for tokens
                            const { tokens } = await this.oAuth2Client!.getToken(code);
                            this.oAuth2Client!.setCredentials(tokens);

                            // 3. Save tokens to disk
                            fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens));
                            resolve(true);
                        } else {
                            reject(new Error('No code found in URL'));
                        }
                    }
                } catch (e) {
                    server.close();
                    reject(e);
                }
            });

            // Listen on random available port
            server.listen(0, async () => {
                server.close();
                server.listen(3000, () => {
                    // Generate Auth URL
                    const authUrl = this.oAuth2Client!.generateAuthUrl({
                        access_type: 'offline',
                        scope: SCOPES,
                    });

                    // Open Browser
                    shell.openExternal(authUrl);
                });
            });

            server.on('error', (err) => {
                reject(err);
            });
        });
    }

    /**
     * Check if we have valid, non-expired tokens loaded.
     */
    async checkconnection(): Promise<boolean> {
        try {
            if (fs.existsSync(TOKEN_PATH) && this.oAuth2Client) {
                const tokens = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf-8'));
                this.oAuth2Client.setCredentials(tokens);

                // Check if the access token is expired (or will expire within 60s)
                const expiresAt = tokens.expiry_date as number | undefined;
                const isExpired = expiresAt ? Date.now() >= expiresAt - 60_000 : false;

                if (isExpired && tokens.refresh_token) {
                    console.log('Google Drive: Access token expired, refreshing...');
                    const { credentials } = await this.oAuth2Client.refreshAccessToken();
                    this.oAuth2Client.setCredentials(credentials);
                    fs.writeFileSync(TOKEN_PATH, JSON.stringify(credentials));
                    console.log('Google Drive: Token refreshed successfully.');
                } else if (isExpired) {
                    console.warn('Google Drive: Token expired and no refresh_token present. Re-auth required.');
                    return false;
                }

                return true;
            }
        } catch (error) {
            console.error('Error loading/refreshing tokens', error);
        }
        return false;
    }

    async logout(): Promise<void> {
        if (fs.existsSync(TOKEN_PATH)) {
            fs.unlinkSync(TOKEN_PATH);
        }
    }

    /**
     * Upload a JSON string as a file to a specific folder (created if missing).
     */
    async uploadFile(filename: string, content: string): Promise<boolean> {
        try {
            if (!(await this.checkconnection()) || !this.oAuth2Client) {
                throw new Error("Not authenticated");
            }

            // 1. Find or Create "BillingApp_Backups" folder
            let folderId = await this.findFolderId('BillingApp_Backups');
            if (!folderId) {
                folderId = await this.createFolder('BillingApp_Backups');
            }

            // 2. Upload File using Drive v3 multipart upload
            const boundary = '-------314159265358979323846';
            const delimiter = "\r\n--" + boundary + "\r\n";
            const close_delim = "\r\n--" + boundary + "--";

            const fileMetadata = {
                name: filename,
                parents: [folderId]
            };

            const multipartRequestBody =
                delimiter +
                'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
                JSON.stringify(fileMetadata) +
                delimiter +
                'Content-Type: application/json\r\n\r\n' +
                content +
                close_delim;

            await this.oAuth2Client.request({
                url: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
                method: 'POST',
                headers: {
                    'Content-Type': 'multipart/related; boundary=' + boundary
                },
                data: multipartRequestBody
            });

            return true;
        } catch (error) {
            console.error('Upload failed:', error);
            return false;
        }
    }

    private async findFolderId(name: string): Promise<string | null> {
        if (!this.oAuth2Client) return null;
        try {
            const res: any = await this.oAuth2Client.request({
                url: 'https://www.googleapis.com/drive/v3/files',
                params: {
                    q: `mimeType='application/vnd.google-apps.folder' and name='${name}' and trashed=false`,
                    fields: 'files(id, name)',
                    spaces: 'drive'
                }
            });
            if (res.data?.files && res.data.files.length > 0) {
                return res.data.files[0].id;
            }
        } catch (err) {
            console.error('Error finding folder:', err);
        }
        return null;
    }

    private async createFolder(name: string): Promise<string> {
        if (!this.oAuth2Client) throw new Error("OAuth client not initialized");
        const fileMetadata = {
            name: name,
            mimeType: 'application/vnd.google-apps.folder'
        };
        const res: any = await this.oAuth2Client.request({
            url: 'https://www.googleapis.com/drive/v3/files',
            method: 'POST',
            data: fileMetadata
        });
        return res.data?.id;
    }
}

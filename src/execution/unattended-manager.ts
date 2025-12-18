export interface UnattendedConfig {
    type: 'ubuntu' | 'windows';
    hostname: string;
    username: string;
    password?: string;
    locale: string;
    keyboard: string;
}

export class UnattendedManager {
    public generateConfig(config: UnattendedConfig): string {
        if (config.type === 'ubuntu') {
            return this.generateUbuntu(config);
        } else {
            return this.generateWindows(config);
        }
    }

    private generateUbuntu(config: UnattendedConfig): string {
        // Generate autoinstall.yaml
        return `#cloud-config
autoinstall:
  version: 1
  identity:
    hostname: ${config.hostname}
    password: "${config.password || 'ubuntu'}"
    username: ${config.username}
  locale: ${config.locale}
  keyboard:
    layout: ${config.keyboard}
  ssh:
    install-server: true
    allow-pw: true
`;
    }

    private generateWindows(config: UnattendedConfig): string {
        // Generate autounattend.xml (Simplified placeholder)
        // A real Windows XML is huge. This is a starter template.
        return `<?xml version="1.0" encoding="utf-8"?>
<unattend xmlns="urn:schemas-microsoft-com:unattend">
    <settings pass="specialize">
        <component name="Microsoft-Windows-Shell-Setup" processorArchitecture="amd64" publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS" xmlns:wcm="http://schemas.microsoft.com/WMIConfig/2002/State" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
            <ComputerName>${config.hostname}</ComputerName>
        </component>
    </settings>
    <settings pass="oobeSystem">
        <component name="Microsoft-Windows-Shell-Setup" processorArchitecture="amd64" publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS" xmlns:wcm="http://schemas.microsoft.com/WMIConfig/2002/State" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
            <UserAccounts>
                <LocalAccounts>
                    <LocalAccount wcm:action="add">
                        <Password>
                            <Value>${config.password || 'password'}</Value>
                            <PlainText>true</PlainText>
                        </Password>
                        <Description>User Account</Description>
                        <DisplayName>${config.username}</DisplayName>
                        <Group>Administrators</Group>
                        <Name>${config.username}</Name>
                    </LocalAccount>
                </LocalAccounts>
            </UserAccounts>
        </component>
    </settings>
</unattend>`;
    }
}

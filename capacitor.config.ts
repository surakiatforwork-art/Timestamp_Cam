import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
    appId: 'com.example.timestamp',
    appName: 'Timestamp',
    webDir: 'dist',
    ios: {
        includePlugins: ['@capacitor/camera', '@capacitor/filesystem', '@capacitor/geolocation'],
    },
    android: {
        allowMixedContent: true,
    },
    server: {
        androidScheme: 'https',
    },
};

export default config;

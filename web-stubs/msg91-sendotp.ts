/** MSG91's OTP widget is available only in native iOS and Android builds. */
export class OTPWidget {
  static async initializeWidget(_widgetId: string, _tokenAuth: string) {}
  static async sendOTP(_body: unknown) {
    throw new Error("MSG91 Invisible OTP requires the iOS/Android app build (not web).");
  }
  static async verifyOTP(_body: unknown) {
    throw new Error("MSG91 Invisible OTP requires the iOS/Android app build (not web).");
  }
  static async retryOTP(_body: unknown) {
    throw new Error("MSG91 Invisible OTP requires the iOS/Android app build (not web).");
  }
  static async getWidgetProcess() {
    return null;
  }
}

export class BiometricAuth {}
export const DefaultWidget = () => null;

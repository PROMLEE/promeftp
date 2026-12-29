// Only compiled on the disposable macOS runner. Add a unique synthetic item owned by
// this test process, then exercise the exact same asynchronous lookup as the app.
#import <Foundation/Foundation.h>
#include <node_api.h>
#include "../native/otp-keychain.h"

static NSString *fixture;
static napi_value prepare(napi_env env, napi_callback_info info) {
    fixture = [@"PromeFTP-ci-" stringByAppendingString:NSUUID.UUID.UUIDString];
    NSDictionary *item = @{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: fixture,
        (__bridge id)kSecAttrAccount: @"pam",
        (__bridge id)kSecValueData: [@"GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" dataUsingEncoding:NSUTF8StringEncoding]
    };
    if (SecItemAdd((__bridge CFDictionaryRef)item, nullptr) != errSecSuccess) {
        napi_throw_error(env, nullptr, "Cannot create test item");
        return nullptr;
    }
    napi_value value;
    napi_create_string_utf8(env, fixture.UTF8String, NAPI_AUTO_LENGTH, &value);
    return value;
}
static napi_value cleanup(napi_env env, napi_callback_info info) {
    NSDictionary *item = @{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: fixture,
        (__bridge id)kSecAttrAccount: @"pam"
    };
    if (SecItemDelete((__bridge CFDictionaryRef)item) != errSecSuccess)
        napi_throw_error(env, nullptr, "Cannot remove test item");
    return nullptr;
}
NAPI_MODULE_INIT() {
    napi_property_descriptor props[] = {
        {"prepare", nullptr, prepare, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"cleanup", nullptr, cleanup, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"read", nullptr, importOtpItem, nullptr, nullptr, nullptr, napi_default, nullptr},
    };
    napi_define_properties(env, exports, 3, props);
    return exports;
}

#import <Security/Security.h>

// One exact generic-password lookup after native confirmation. Run off the UI thread
// because the OS may wait for the owner to authorize access.
struct OtpRequest {
    napi_async_work work;
    napi_deferred deferred;
    NSString *service;
    NSString *account;
    NSData *data;
};

static void lookupOtp(napi_env, void *pointer) {
    @autoreleasepool {
        auto r = static_cast<OtpRequest *>(pointer);
        NSDictionary *query = @{
            (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
            (__bridge id)kSecAttrService: r->service,
            (__bridge id)kSecAttrAccount: r->account,
            (__bridge id)kSecMatchLimit: (__bridge id)kSecMatchLimitOne,
            (__bridge id)kSecReturnData: @YES
        };
        CFTypeRef result = nullptr;
        if (SecItemCopyMatching((__bridge CFDictionaryRef)query, &result) == errSecSuccess)
            r->data = CFBridgingRelease(result);
    }
}

static void completeOtp(napi_env env, napi_status status, void *pointer) {
    auto r = static_cast<OtpRequest *>(pointer);
    napi_value value;
    if (status == napi_ok && r->data.length && r->data.length <= 4096 &&
        napi_create_string_utf8(env, (const char *)r->data.bytes, r->data.length, &value) == napi_ok) {
        napi_resolve_deferred(env, r->deferred, value);
    } else {
        napi_get_undefined(env, &value);
        napi_reject_deferred(env, r->deferred, value);
    }
    napi_delete_async_work(env, r->work);
    delete r;
}

static napi_value importOtpItem(napi_env env, napi_callback_info info) {
    napi_value args[2], promise, name;
    size_t count = 2;
    char fields[2][1024];
    if (napi_get_cb_info(env, info, &count, args, nullptr, nullptr) != napi_ok || count != 2)
        return nullptr;
    for (int i = 0; i < 2; ++i) {
        size_t length = 0;
        if (napi_get_value_string_utf8(env, args[i], fields[i], sizeof fields[i], &length) != napi_ok ||
            !length || length >= sizeof fields[i] - 1 || strlen(fields[i]) != length) {
            napi_throw_error(env, nullptr, "Invalid OTP item");
            return nullptr;
        }
    }
    auto r = new OtpRequest{};
    r->service = [NSString stringWithUTF8String:fields[0]];
    r->account = [NSString stringWithUTF8String:fields[1]];
    if (napi_create_promise(env, &r->deferred, &promise) != napi_ok ||
        napi_create_string_utf8(env, "OTP import", NAPI_AUTO_LENGTH, &name) != napi_ok ||
        napi_create_async_work(env, nullptr, name, lookupOtp, completeOtp, r, &r->work) != napi_ok ||
        napi_queue_async_work(env, r->work) != napi_ok) {
        if (r->work) napi_delete_async_work(env, r->work);
        delete r;
        napi_throw_error(env, nullptr, "Cannot start OTP import");
        return nullptr;
    }
    return promise;
}

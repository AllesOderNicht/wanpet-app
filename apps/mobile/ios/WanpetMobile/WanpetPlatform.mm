#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import "WanpetChatStream.h"
#import <os/log.h>
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <CommonCrypto/CommonDigest.h>
#import <AVFoundation/AVFoundation.h>
#import <CoreLocation/CoreLocation.h>
#import <UIKit/UIKit.h>
#import <Photos/Photos.h>
#import <ImageIO/ImageIO.h>
#import <TargetConditionals.h>
#if DEBUG && TARGET_OS_SIMULATOR
#import <React/RCTHTTPRequestHandler.h>

static BOOL WPDirectLoopback(NSURL *url) {
  return [NSProcessInfo.processInfo.arguments containsObject:@"--wanpet-direct-loopback"] &&
      [url.scheme isEqualToString:@"http"] &&
      ([url.host isEqualToString:@"127.0.0.1"] || [url.host isEqualToString:@"localhost"]);
}
#endif

static NSURLSessionConfiguration *WPEphemeralNetworkConfiguration(NSURL *url) {
  NSURLSessionConfiguration *config = [NSURLSessionConfiguration ephemeralSessionConfiguration];
#if DEBUG && TARGET_OS_SIMULATOR
  if (WPDirectLoopback(url)) config.connectionProxyDictionary = @{};
#endif
  return config;
}

@interface WPRequest : NSObject <NSURLSessionDataDelegate>
@property(nonatomic,strong) NSURLSession *session;
@property(nonatomic,strong) NSMutableData *data;
@property(nonatomic,strong) NSHTTPURLResponse *response;
@property(nonatomic,strong) NSURL *assetFile;
@property(nonatomic,copy) NSString *assetHash;
@property(nonatomic,assign) NSInteger assetBytes;
@property(nonatomic,assign) BOOL savePhoto;
@property(nonatomic,copy) RCTPromiseResolveBlock resolve;
@property(nonatomic,copy) RCTPromiseRejectBlock reject;
@end
@implementation WPRequest
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request completionHandler:(void (^)(NSURLRequest *))completionHandler { completionHandler(nil); }
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveResponse:(NSURLResponse *)response completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
  self.response = (NSHTTPURLResponse *)response;
  completionHandler(response.expectedContentLength > (self.savePhoto ? 10 : self.assetFile ? 4 : 2) * 1024 * 1024 ? NSURLSessionResponseCancel : NSURLSessionResponseAllow);
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)data {
  if (self.data.length + data.length > (self.savePhoto ? 10 : self.assetFile ? 4 : 2) * 1024 * 1024) { [task cancel]; return; }
  [self.data appendData:data];
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
  if(self.savePhoto){
    NSString *mime=self.response.MIMEType.lowercaseString;
    CGImageSourceRef source=CGImageSourceCreateWithData((__bridge CFDataRef)self.data,NULL);
    NSString *type=source?(__bridge NSString *)CGImageSourceGetType(source):nil;
    NSDictionary *properties=source?CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source,0,NULL)):nil;
    NSInteger width=[properties[(__bridge NSString *)kCGImagePropertyPixelWidth] integerValue],height=[properties[(__bridge NSString *)kCGImagePropertyPixelHeight] integerValue];
    BOOL valid=!error&&self.response.statusCode==200&&source&&CGImageSourceGetStatus(source)==kCGImageStatusComplete&&CGImageSourceGetCount(source)==1&&width>0&&height>0&&width<=8192&&height<=8192&&width*height<=36000000&&(([mime isEqualToString:@"image/jpeg"]&&[type isEqualToString:@"public.jpeg"])||([mime isEqualToString:@"image/png"]&&[type isEqualToString:@"public.png"]));
    if(source)CFRelease(source);
    [session finishTasksAndInvalidate];self.session=nil;
    if(!valid){self.reject(self.response.statusCode==401?@"UNAUTHENTICATED":self.response.statusCode==404?@"IMAGE_NOT_FOUND":@"IMAGE_DOWNLOAD_FAILED",@"Cannot download image",nil);return;}
    NSURL *file=[NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:[NSString stringWithFormat:@"wanpet-%@.%@",NSUUID.UUID.UUIDString,[mime isEqualToString:@"image/png"]?@"png":@"jpg"]]];
    NSError *writeError=nil;
    if(![self.data writeToURL:file options:NSDataWritingAtomic|NSDataWritingFileProtectionComplete error:&writeError]){[[NSFileManager defaultManager] removeItemAtURL:file error:nil];self.reject(@"IMAGE_SAVE_FAILED",@"Cannot save image",nil);return;}
    self.data=nil;
    [[PHPhotoLibrary sharedPhotoLibrary] performChanges:^{[PHAssetChangeRequest creationRequestForAssetFromImageAtFileURL:file];} completionHandler:^(BOOL success,NSError *saveError){
      [[NSFileManager defaultManager] removeItemAtURL:file error:nil];
      if(success)self.resolve(nil);else self.reject(@"IMAGE_SAVE_FAILED",@"Cannot save image",nil);
    }];
    return;
  }
  if(self.assetFile){
    unsigned char hash[CC_SHA256_DIGEST_LENGTH];CC_SHA256(self.data.bytes,(CC_LONG)self.data.length,hash);
    NSMutableString *hex=[NSMutableString new];for(int i=0;i<CC_SHA256_DIGEST_LENGTH;i++)[hex appendFormat:@"%02x",hash[i]];
    NSError *writeError=nil;
    const unsigned char pngHeader[]={137,80,78,71,13,10,26,10};
    BOOL valid=!error&&self.response.statusCode==200&&self.data.length==self.assetBytes&&self.data.length>=8&&memcmp(self.data.bytes,pngHeader,8)==0&&[hex isEqualToString:self.assetHash];
    if(valid&&[self.data writeToURL:self.assetFile options:NSDataWritingAtomic|NSDataWritingFileProtectionCompleteUntilFirstUserAuthentication error:&writeError])self.resolve(self.assetFile.path);
    else self.reject(@"ASSET_DOWNLOAD_FAILED",@"Cannot verify asset",nil);
    [session finishTasksAndInvalidate];self.session=nil;return;
  }
  NSString *body = [[NSString alloc] initWithData:self.data encoding:NSUTF8StringEncoding];
  if (error || !body) self.reject(@"NETWORK", @"Request failed", nil);
  else self.resolve(@{@"status":@(self.response.statusCode), @"body":body});
  [session finishTasksAndInvalidate]; self.session = nil;
}
@end

@interface WanpetPlatform : RCTEventEmitter <CLLocationManagerDelegate>
@property(nonatomic,strong) NSMutableDictionary<NSString *,WPChatStream *> *chatStreams;
@property(nonatomic,copy) NSString *lifeEventConnectionId;
@property(nonatomic,strong) WPChatTimingLog *chatTiming;
@property(nonatomic,strong) NSOperationQueue *chatOperations;
@property(nonatomic,strong) dispatch_queue_t chatQueue;
@property(nonatomic,assign) BOOL chatForeground;
@property(nonatomic,assign) BOOL chatInvalidated;
@property(nonatomic,strong) id chatBackgroundObserver;
@property(nonatomic,strong) id chatForegroundObserver;
@property(nonatomic,strong) CLLocationManager *locationManager;
@property(nonatomic,strong) CLGeocoder *geocoder;
@property(nonatomic,copy) RCTPromiseResolveBlock cityResolve;
@property(nonatomic,copy) RCTPromiseRejectBlock cityReject;
@property(nonatomic,strong) AVAudioRecorder *recorder;
@property(nonatomic,strong) NSURL *recordingFile;
@property(nonatomic,assign) NSInteger recordingGeneration;
@property(nonatomic,copy) NSString *audioCategory;
@property(nonatomic,copy) NSString *audioMode;
@property(nonatomic,assign) AVAudioSessionCategoryOptions audioOptions;
@end
#if DEBUG && TARGET_OS_SIMULATOR
@interface WanpetPlatform (ObservationProxy)
@end

@implementation WanpetPlatform (ObservationProxy)
+ (void)load {
  NSString *base = [NSBundle.mainBundle objectForInfoDictionaryKey:@"WanpetAPIBaseURL"];
  if (!WPDirectLoopback([NSURL URLWithString:base ?: @""])) return;
  RCTSetCustomNSURLSessionConfigurationProvider(^NSURLSessionConfiguration *{
    NSURLSessionConfiguration *config = [NSURLSessionConfiguration defaultSessionConfiguration];
    config.connectionProxyDictionary = @{};
    if ([NSBundle.mainBundle objectForInfoDictionaryKey:@"ReactNetworkForceWifiOnly"]) {
      config.allowsCellularAccess = ![[NSBundle.mainBundle objectForInfoDictionaryKey:@"ReactNetworkForceWifiOnly"] boolValue];
    }
    config.HTTPShouldSetCookies = YES;
    config.HTTPCookieAcceptPolicy = NSHTTPCookieAcceptPolicyAlways;
    config.HTTPCookieStorage = NSHTTPCookieStorage.sharedHTTPCookieStorage;
    return config;
  });
}
@end
#endif

@implementation WanpetPlatform
RCT_EXPORT_MODULE();
static char WPChatQueueKey;
- (instancetype)init {
  self=[super init];
  if(self){
    self.recordingFile=[NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:@"wanpet-recording.wav"]];[[NSFileManager defaultManager] removeItemAtURL:self.recordingFile error:nil];
    self.chatStreams=[NSMutableDictionary new];self.chatQueue=dispatch_queue_create("com.wanpet.chat-stream",DISPATCH_QUEUE_SERIAL);dispatch_queue_set_specific(self.chatQueue,&WPChatQueueKey,&WPChatQueueKey,NULL);
    NSURL *cache=[[NSFileManager defaultManager] URLsForDirectory:NSCachesDirectory inDomains:NSUserDomainMask].firstObject;
    self.chatTiming=[[WPChatTimingLog alloc] initWithURL:[cache URLByAppendingPathComponent:@"wanpet-chat-stream.jsonl"] emit:^(NSString *json){
      static os_log_t log;static dispatch_once_t once;dispatch_once(&once,^{log=os_log_create("com.wanpet.network","chat_stream");});os_log_info(log,"[wanpet.chat.stream] %{public}s",json.UTF8String);
    }];
    self.chatOperations=[NSOperationQueue new];self.chatOperations.maxConcurrentOperationCount=1;self.chatOperations.underlyingQueue=self.chatQueue;
    self.chatForeground=UIApplication.sharedApplication.applicationState==UIApplicationStateActive;
    __weak WanpetPlatform *weakSelf=self;
    self.chatBackgroundObserver=[[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidEnterBackgroundNotification object:nil queue:nil usingBlock:^(NSNotification *note){WanpetPlatform *s=weakSelf;if(s)dispatch_async(s.chatQueue,^{s.chatForeground=NO;for(WPChatStream *stream in s.chatStreams.allValues)[stream close:@"background"];});}];
    self.chatForegroundObserver=[[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidBecomeActiveNotification object:nil queue:nil usingBlock:^(NSNotification *note){WanpetPlatform *s=weakSelf;if(s)dispatch_async(s.chatQueue,^{s.chatForeground=YES;});}];
  }
  return self;
}
- (NSArray<NSString *> *)supportedEvents { return @[@"WanpetChatStream"]; }
- (void)stopObserving { dispatch_async(self.chatQueue,^{for(WPChatStream *stream in self.chatStreams.allValues)[stream close:@"cancelled"];}); }
- (void)invalidate {
  [[NSNotificationCenter defaultCenter] removeObserver:self.chatBackgroundObserver];[[NSNotificationCenter defaultCenter] removeObserver:self.chatForegroundObserver];
  void (^cleanup)(void)=^{self.chatInvalidated=YES;for(WPChatStream *stream in self.chatStreams.allValues)[stream close:@"cancelled"];};
  if(dispatch_get_specific(&WPChatQueueKey))cleanup();else dispatch_sync(self.chatQueue,cleanup);
  [super invalidate];
}
RCT_REMAP_METHOD(startChatStream, startChatStreamId:(NSString *)connectionId turnId:(NSString *)turnId token:(NSString *)token after:(nonnull NSNumber *)after resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  [self startStream:connectionId resourceId:turnId token:token after:after lifeEvents:NO resolve:resolve reject:reject];
}
RCT_REMAP_METHOD(startLifeEventStream, startLifeEventStreamId:(NSString *)connectionId petId:(NSString *)petId token:(NSString *)token resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  [self startStream:connectionId resourceId:petId token:token after:@0 lifeEvents:YES resolve:resolve reject:reject];
}
- (void)startStream:(NSString *)connectionId resourceId:(NSString *)turnId token:(NSString *)token after:(NSNumber *)after lifeEvents:(BOOL)lifeEvents resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  if(!connectionId||!turnId||!token||![after isKindOfClass:NSNumber.class]){reject(@"INVALID_INPUT",@"Invalid chat stream",nil);return;}
  dispatch_async(self.chatQueue,^{
    NSRegularExpression *key=[NSRegularExpression regularExpressionWithPattern:@"^[A-Za-z0-9_-]{16,128}$" options:0 error:nil];
    BOOL uuid=turnId.length==36&&[[NSUUID alloc] initWithUUIDString:turnId]&&[turnId isEqualToString:turnId.lowercaseString];
    double cursor=after.doubleValue;
    if([key numberOfMatchesInString:connectionId options:0 range:NSMakeRange(0,connectionId.length)]!=1||!uuid||!token.length||token.length>4096||[token rangeOfCharacterFromSet:[NSCharacterSet characterSetWithRange:NSMakeRange(33,94)].invertedSet].location!=NSNotFound||!isfinite(cursor)||cursor<0||cursor>9007199254740991.0||floor(cursor)!=cursor||self.chatStreams[connectionId]){reject(@"INVALID_INPUT",@"Invalid chat stream",nil);return;}
    NSString *base=[self constantsToExport][@"apiBaseURL"];NSURLComponents *parts=[NSURLComponents componentsWithString:base];
    BOOL allowed=[parts.scheme isEqualToString:@"https"];
#if DEBUG
    NSArray<NSString *> *octets=[parts.host componentsSeparatedByString:@"."];BOOL privateHost=octets.count==4;
    for(NSString *octet in octets){NSInteger n=octet.integerValue;if(n<0||n>255||![octet isEqualToString:[@(n) stringValue]])privateHost=NO;}
    if(privateHost){NSInteger first=[octets[0] integerValue],second=[octets[1] integerValue];privateHost=first==10||(first==172&&second>=16&&second<=31)||(first==192&&second==168);}
    allowed=allowed||([parts.scheme isEqualToString:@"http"]&&(privateHost||[parts.host isEqualToString:@"localhost"]||[parts.host isEqualToString:@"127.0.0.1"])&&parts.port!=nil);
#endif
    if(!allowed||!parts.host.length||parts.user||parts.password||parts.query||parts.fragment||!parts.URL){reject(@"INVALID_ENDPOINT",@"Invalid chat endpoint",nil);return;}
    if(self.chatInvalidated){reject(@"SSE_UNAVAILABLE",@"Chat stream unavailable",nil);return;}
    if(!self.chatForeground){reject(@"STREAM_BACKGROUND",@"Open app to stream chat",nil);return;}
    NSUInteger chats=self.chatStreams.count-(self.lifeEventConnectionId ? 1 : 0);
    if((lifeEvents && self.lifeEventConnectionId)||(!lifeEvents && chats>=4)){reject(@"STREAM_LIMIT",@"Too many streams",nil);return;}
    NSString *url=[[base stringByTrimmingCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@"/"]] stringByAppendingFormat:(lifeEvents ? @"/me/pets/%@/events/stream" : @"/me/pet/chat/%@/stream"),turnId];
    NSMutableURLRequest *request=[NSMutableURLRequest requestWithURL:[NSURL URLWithString:url]];
    request.allHTTPHeaderFields=@{@"Authorization":[@"Bearer " stringByAppendingString:token],@"Accept":@"text/event-stream",@"Cache-Control":@"no-cache",@"Accept-Encoding":@"identity"};
    if(cursor>0)[request setValue:[NSString stringWithFormat:@"%.0f",cursor] forHTTPHeaderField:@"Last-Event-ID"];
    NSURLSessionConfiguration *config=WPEphemeralNetworkConfiguration(request.URL);config.timeoutIntervalForRequest=45;config.HTTPShouldSetCookies=NO;config.URLCredentialStorage=nil;config.URLCache=nil;
    __weak WanpetPlatform *weakSelf=self;
    WPChatStream *stream=[[WPChatStream alloc] initWithId:connectionId trace:WPChatStreamTrace(turnId) request:request configuration:config queue:self.chatOperations headerTimeout:12 idleTimeout:45 diagnostic:^(NSDictionary *metadata){
      if(!lifeEvents)[weakSelf.chatTiming record:metadata completion:nil];
    } emit:^(NSDictionary *event){WanpetPlatform *s=weakSelf;if(s&&!s.chatInvalidated)[s sendEventWithName:@"WanpetChatStream" body:event];} complete:^{[weakSelf.chatStreams removeObjectForKey:connectionId];if([weakSelf.lifeEventConnectionId isEqualToString:connectionId])weakSelf.lifeEventConnectionId=nil;}];
    if(lifeEvents)self.lifeEventConnectionId=connectionId;
    self.chatStreams[connectionId]=stream;[stream start];resolve(nil);
  });
}
RCT_REMAP_METHOD(stopChatStream, stopChatStreamId:(NSString *)connectionId resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  if(!connectionId){reject(@"INVALID_INPUT",@"Invalid chat stream",nil);return;}
  dispatch_async(self.chatQueue,^{[self.chatStreams[connectionId] close:@"cancelled"];resolve(nil);});
}
RCT_REMAP_METHOD(recordChatTiming, recordChatTiming:(NSDictionary *)metadata resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  [self.chatTiming record:metadata completion:^(NSError *error){if(!error)resolve(nil);else reject([error.domain isEqualToString:@"WanpetChatTiming"]&&error.code==1?@"INVALID_CHAT_TIMING":@"CHAT_TIMING_STORAGE",@"Cannot persist chat timing",nil);}];
}
- (void)clearCity {
  [self.locationManager stopUpdatingLocation];self.locationManager.delegate=nil;self.locationManager=nil;
  [self.geocoder cancelGeocode];self.geocoder=nil;self.cityResolve=nil;self.cityReject=nil;
}
- (void)cityFailure:(NSString *)code {
  if(self.cityReject)self.cityReject(code,@"City location unavailable",nil);[self clearCity];
}
RCT_REMAP_METHOD(locateCity, locateCityResolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    if(self.cityResolve){reject(@"LOCATION_BUSY",@"City lookup in progress",nil);return;}
    if(UIApplication.sharedApplication.applicationState!=UIApplicationStateActive){reject(@"LOCATION_UNAVAILABLE",@"Open the app to locate your city",nil);return;}
    if(!CLLocationManager.locationServicesEnabled){reject(@"LOCATION_SERVICES_DISABLED",@"Enable location services to find your city",nil);return;}
    self.cityResolve=resolve;self.cityReject=reject;self.locationManager=[CLLocationManager new];self.locationManager.delegate=self;self.locationManager.desiredAccuracy=kCLLocationAccuracyThreeKilometers;
    CLAuthorizationStatus status=self.locationManager.authorizationStatus;
    if(status==kCLAuthorizationStatusDenied||status==kCLAuthorizationStatusRestricted){[self cityFailure:@"LOCATION_DENIED"];return;}
    if(status==kCLAuthorizationStatusNotDetermined)[self.locationManager requestWhenInUseAuthorization];else [self.locationManager requestLocation];
    CLLocationManager *manager=self.locationManager;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,20*NSEC_PER_SEC),dispatch_get_main_queue(),^{if(self.locationManager==manager)[self cityFailure:@"LOCATION_TIMEOUT"];});
  });
}
- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
  if(manager!=self.locationManager)return;
  CLAuthorizationStatus status=manager.authorizationStatus;
  if(status==kCLAuthorizationStatusAuthorizedWhenInUse||status==kCLAuthorizationStatusAuthorizedAlways)[manager requestLocation];
  else if(status==kCLAuthorizationStatusDenied||status==kCLAuthorizationStatusRestricted)[self cityFailure:@"LOCATION_DENIED"];
}
- (void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {if(manager==self.locationManager)[self cityFailure:error.code==kCLErrorDenied?@"LOCATION_DENIED":@"LOCATION_UNAVAILABLE"];}
- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
  if(manager!=self.locationManager||self.geocoder)return;
  CLLocation *location=locations.lastObject;if(!location)return;
  self.geocoder=[CLGeocoder new];
  [self.geocoder reverseGeocodeLocation:location completionHandler:^(NSArray<CLPlacemark *> *places,NSError *error){dispatch_async(dispatch_get_main_queue(),^{
    if(manager!=self.locationManager)return;
    CLPlacemark *place=places.firstObject;NSString *name=place.locality?:place.administrativeArea;
    if(error||!name.length||place.ISOcountryCode.length!=2){[self cityFailure:error?@"LOCATION_UNAVAILABLE":@"CITY_NOT_FOUND"];return;}
    self.cityResolve(@{@"name":name,@"countryCode":place.ISOcountryCode,@"latitude":@(round(location.coordinate.latitude*10)/10),@"longitude":@(round(location.coordinate.longitude*10)/10)});[self clearCity];
  });}];
}
RCT_REMAP_METHOD(saveImage, saveImageId:(NSString *)imageId token:(NSString *)token resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSString *base=[self constantsToExport][@"apiBaseURL"];
  NSURLComponents *parts=[NSURLComponents componentsWithString:base];
  BOOL allowed=[parts.scheme isEqualToString:@"https"];
#if DEBUG
  allowed=allowed||([parts.scheme isEqualToString:@"http"]&&([parts.host isEqualToString:@"localhost"]||[parts.host isEqualToString:@"127.0.0.1"])&&parts.port!=nil);
#endif
  if(!allowed||!parts.host.length||parts.user||parts.password||parts.fragment||parts.query||!parts.URL||imageId.length!=36||![[NSUUID alloc] initWithUUIDString:imageId]||![imageId isEqualToString:imageId.lowercaseString]||!token.length||token.length>4096||[token rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location!=NSNotFound){reject(@"INVALID_INPUT",@"Invalid image request",nil);return;}
  NSString *url=[[base stringByTrimmingCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@"/"]] stringByAppendingFormat:@"/me/media/%@/content?preview=0",imageId];
  void (^download)(void)=^{
    NSMutableURLRequest *request=[NSMutableURLRequest requestWithURL:[NSURL URLWithString:url]];request.allHTTPHeaderFields=@{@"Authorization":[@"Bearer " stringByAppendingString:token]};
    NSURLSessionConfiguration *config=WPEphemeralNetworkConfiguration(request.URL);config.timeoutIntervalForRequest=20;config.timeoutIntervalForResource=20;config.HTTPShouldSetCookies=NO;config.URLCredentialStorage=nil;config.URLCache=nil;
    WPRequest *delegate=[WPRequest new];delegate.resolve=resolve;delegate.reject=reject;delegate.data=[NSMutableData new];delegate.savePhoto=YES;
    delegate.session=[NSURLSession sessionWithConfiguration:config delegate:delegate delegateQueue:nil];[[delegate.session dataTaskWithRequest:request] resume];
  };
  dispatch_async(dispatch_get_main_queue(),^{
    PHAuthorizationStatus status=[PHPhotoLibrary authorizationStatusForAccessLevel:PHAccessLevelAddOnly];
    if(status==PHAuthorizationStatusNotDetermined){[PHPhotoLibrary requestAuthorizationForAccessLevel:PHAccessLevelAddOnly handler:^(PHAuthorizationStatus result){if(result==PHAuthorizationStatusAuthorized||result==PHAuthorizationStatusLimited)download();else reject(@"PHOTO_PERMISSION_DENIED",@"Allow saving photos in Settings",nil);}];}
    else if(status==PHAuthorizationStatusAuthorized||status==PHAuthorizationStatusLimited)download();
    else reject(@"PHOTO_PERMISSION_DENIED",@"Allow saving photos in Settings",nil);
  });
}
RCT_REMAP_METHOD(cacheAsset, cacheAssetURL:(NSString *)url token:(NSString *)token accountId:(NSString *)accountId version:(NSString *)version hash:(NSString *)hash bytes:(nonnull NSNumber *)bytes resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSURLComponents *parts=[NSURLComponents componentsWithString:url];
  BOOL allowed=[parts.scheme isEqualToString:@"https"];
#if DEBUG
  allowed=allowed||([parts.scheme isEqualToString:@"http"]&&([parts.host isEqualToString:@"localhost"]||[parts.host isEqualToString:@"127.0.0.1"])&&parts.port!=nil);
#endif
  NSRegularExpression *sha=[NSRegularExpression regularExpressionWithPattern:@"^[a-f0-9]{64}$" options:0 error:nil];
  if(!allowed||parts.user||parts.password||parts.fragment||parts.query||!parts.URL||![parts.path containsString:@"/me/content-assets/"]||![[NSUUID alloc] initWithUUIDString:accountId]||![[NSUUID alloc] initWithUUIDString:version]||[sha numberOfMatchesInString:hash options:0 range:NSMakeRange(0,hash.length)]!=1||bytes.integerValue<1||bytes.integerValue>4194304){reject(@"INVALID_INPUT",@"Invalid asset",nil);return;}
  NSURL *root=[[[[NSFileManager defaultManager] URLsForDirectory:NSCachesDirectory inDomains:NSUserDomainMask].firstObject URLByAppendingPathComponent:@"WanpetContent"] URLByAppendingPathComponent:[NSString stringWithFormat:@"%@/%@",accountId,version]];
  NSError *error=nil;if(![[NSFileManager defaultManager] createDirectoryAtURL:root withIntermediateDirectories:YES attributes:nil error:&error]){reject(@"STORAGE",@"Cannot cache asset",nil);return;}
  NSMutableURLRequest *request=[NSMutableURLRequest requestWithURL:parts.URL];request.allHTTPHeaderFields=@{@"Authorization":[@"Bearer " stringByAppendingString:token]};
  NSURLSessionConfiguration *config=WPEphemeralNetworkConfiguration(request.URL);config.timeoutIntervalForResource=20;config.HTTPShouldSetCookies=NO;config.URLCredentialStorage=nil;config.URLCache=nil;
  WPRequest *delegate=[WPRequest new];delegate.resolve=resolve;delegate.reject=reject;delegate.data=[NSMutableData new];delegate.assetFile=[root URLByAppendingPathComponent:[hash stringByAppendingString:@".png"]];delegate.assetHash=hash;delegate.assetBytes=bytes.integerValue;
  delegate.session=[NSURLSession sessionWithConfiguration:config delegate:delegate delegateQueue:nil];[[delegate.session dataTaskWithRequest:request] resume];
}
- (void)clearRecording {
  self.recordingGeneration++;[self.recorder stop];self.recorder=nil;
  [[NSFileManager defaultManager] removeItemAtURL:self.recordingFile error:nil];
  if(self.audioCategory){[[AVAudioSession sharedInstance] setCategory:self.audioCategory mode:self.audioMode options:self.audioOptions error:nil];self.audioCategory=nil;}
}
RCT_REMAP_METHOD(startRecording, startRecordingResolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    if(self.recorder){reject(@"RECORDING_BUSY",@"Recording already started",nil);return;}
    NSInteger generation=++self.recordingGeneration;
    [[AVAudioSession sharedInstance] requestRecordPermission:^(BOOL granted){dispatch_async(dispatch_get_main_queue(), ^{
      if(generation!=self.recordingGeneration){reject(@"RECORDING_CANCELLED",@"Recording cancelled",nil);return;}
      if(!granted){reject(@"MICROPHONE_DENIED",@"Microphone permission required",nil);return;}
      AVAudioSession *audio=[AVAudioSession sharedInstance];self.audioCategory=audio.category;self.audioMode=audio.mode;self.audioOptions=audio.categoryOptions;
      NSError *error=nil;
      [audio setCategory:AVAudioSessionCategoryPlayAndRecord mode:AVAudioSessionModeDefault options:AVAudioSessionCategoryOptionMixWithOthers|AVAudioSessionCategoryOptionDefaultToSpeaker error:&error];
      if(!error)[audio setActive:YES error:&error];
      NSDictionary *settings=@{AVFormatIDKey:@(kAudioFormatLinearPCM),AVSampleRateKey:@16000,AVNumberOfChannelsKey:@1,AVLinearPCMBitDepthKey:@16,AVLinearPCMIsFloatKey:@NO,AVLinearPCMIsBigEndianKey:@NO};
      if(!error)self.recorder=[[AVAudioRecorder alloc] initWithURL:self.recordingFile settings:settings error:&error];
      if(error||![self.recorder recordForDuration:60]){[self clearRecording];reject(@"RECORDING_FAILED",@"Cannot start recording",nil);return;}
      [[NSFileManager defaultManager] setAttributes:@{NSFileProtectionKey:NSFileProtectionComplete} ofItemAtPath:self.recordingFile.path error:nil];resolve(nil);
    });}];
  });
}
RCT_REMAP_METHOD(stopRecording, stopRecordingResolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self.recorder stop];NSData *data=[NSData dataWithContentsOfURL:self.recordingFile];
    NSString *encoded=data.length>=44&&data.length<=1940000?[data base64EncodedStringWithOptions:0]:nil;
    [self clearRecording];if(encoded)resolve(@{@"audio":encoded});else reject(@"RECORDING_FAILED",@"Cannot read recording",nil);
  });
}
RCT_REMAP_METHOD(cancelRecording, cancelRecordingResolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{[self clearRecording];resolve(nil);});
}
+ (BOOL)requiresMainQueueSetup { return YES; }
- (NSDictionary *)constantsToExport {
  NSString *base = [[NSBundle mainBundle] objectForInfoDictionaryKey:@"WanpetAPIBaseURL"];
#if DEBUG
  if (!base.length) base = @"http://127.0.0.1:3100/v1";
#endif
  return @{@"apiBaseURL":base ?: @"", @"resourcePath":[NSBundle mainBundle].resourcePath ?: @""};
}
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(nowMilliseconds) { return @([NSProcessInfo processInfo].systemUptime * 1000.0); }
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(cityPermission) {
  CLAuthorizationStatus status=[CLLocationManager authorizationStatus];
  return status==kCLAuthorizationStatusAuthorizedWhenInUse||status==kCLAuthorizationStatusAuthorizedAlways?@"granted":status==kCLAuthorizationStatusNotDetermined?@"undetermined":@"denied";
}
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(newKey) {
  unsigned char bytes[24];
  if (SecRandomCopyBytes(kSecRandomDefault, sizeof(bytes), bytes) != errSecSuccess) return nil;
  NSMutableString *key = [NSMutableString new];
  for (int i=0;i<24;i++) [key appendFormat:@"%02x",bytes[i]];
  return key;
}
- (NSMutableDictionary *)credentialQuery:(NSString *)key {
  return [@{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService:[[[NSBundle mainBundle] bundleIdentifier] stringByAppendingString:@".sessions"],
    (__bridge id)kSecAttrAccount:key} mutableCopy];
}
RCT_REMAP_METHOD(readCredential, readCredentialKey:(NSString *)key resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSMutableDictionary *query=[self credentialQuery:key];
  query[(__bridge id)kSecReturnData]=@YES;
  query[(__bridge id)kSecMatchLimit]=(__bridge id)kSecMatchLimitOne;
  CFTypeRef result=NULL; OSStatus status=SecItemCopyMatching((__bridge CFDictionaryRef)query,&result);
  if(status==errSecItemNotFound){resolve([NSNull null]);return;}
  if(status!=errSecSuccess){reject(@"CREDENTIAL_STORAGE",@"Cannot read saved login",nil);return;}
  NSData *data=CFBridgingRelease(result);
  NSString *value=[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
  if(value)resolve(value);else reject(@"CREDENTIAL_STORAGE",@"Cannot read saved login",nil);
}
RCT_REMAP_METHOD(writeCredential, writeCredentialKey:(NSString *)key value:(NSString *)value resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSMutableDictionary *query=[self credentialQuery:key];
  NSDictionary *attributes=@{(__bridge id)kSecValueData:[value dataUsingEncoding:NSUTF8StringEncoding],
    (__bridge id)kSecAttrAccessible:(__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly};
  OSStatus status=SecItemUpdate((__bridge CFDictionaryRef)query,(__bridge CFDictionaryRef)attributes);
  if(status==errSecItemNotFound){[query addEntriesFromDictionary:attributes];status=SecItemAdd((__bridge CFDictionaryRef)query,NULL);}
  if(status==errSecSuccess)resolve(nil);else reject(@"CREDENTIAL_STORAGE",@"Cannot save login",nil);
}
RCT_REMAP_METHOD(removeCredential, removeCredentialKey:(NSString *)key resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  OSStatus status=SecItemDelete((__bridge CFDictionaryRef)[self credentialQuery:key]);
  if(status==errSecSuccess||status==errSecItemNotFound)resolve(nil);else reject(@"CREDENTIAL_STORAGE",@"Cannot remove saved login",nil);
}
RCT_REMAP_METHOD(request, requestURL:(NSString *)url method:(NSString *)method headers:(NSDictionary *)headers body:(NSString *)body resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSURLComponents *parts = [NSURLComponents componentsWithString:url];
  BOOL allowed = [parts.scheme isEqualToString:@"https"];
#if DEBUG
  NSArray<NSString *> *octets = [parts.host componentsSeparatedByString:@"."];
  BOOL privateHost = octets.count == 4;
  for (NSString *octet in octets) {
    NSInteger number = octet.integerValue;
    if (number < 0 || number > 255 || ![octet isEqualToString:[@(number) stringValue]]) privateHost = NO;
  }
  if (privateHost) {
    NSInteger first = octets[0].integerValue, second = octets[1].integerValue;
    privateHost = first == 10 || (first == 172 && second >= 16 && second <= 31) || (first == 192 && second == 168);
  }
  allowed = allowed || ([parts.scheme isEqualToString:@"http"] && (privateHost || [@"127.0.0.1" isEqualToString:parts.host] || [@"localhost" isEqualToString:parts.host]) && parts.port != nil);
#endif
  if (!allowed || !parts.host.length || parts.user || parts.password || parts.fragment || !parts.URL) { reject(@"INVALID_ENDPOINT", @"Invalid endpoint", nil); return; }
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:parts.URL];
  request.HTTPMethod = method; request.allHTTPHeaderFields = headers;
  if (body) request.HTTPBody = [body dataUsingEncoding:NSUTF8StringEncoding];
  NSURLSessionConfiguration *config = WPEphemeralNetworkConfiguration(request.URL);
  config.timeoutIntervalForRequest = 12; config.timeoutIntervalForResource = 12;
  config.HTTPShouldSetCookies = NO; config.URLCredentialStorage = nil; config.URLCache = nil;
  WPRequest *delegate = [WPRequest new]; delegate.resolve=resolve; delegate.reject=reject; delegate.data=[NSMutableData new];
  delegate.session = [NSURLSession sessionWithConfiguration:config delegate:delegate delegateQueue:nil];
  [[delegate.session dataTaskWithRequest:request] resume];
}
- (NSURL *)fileForKey:(NSString *)key error:(NSError **)error {
  NSURL *root = [[[NSFileManager defaultManager] URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject URLByAppendingPathComponent:@"WanpetJournal" isDirectory:YES];
  if (![[NSFileManager defaultManager] createDirectoryAtURL:root withIntermediateDirectories:YES attributes:@{NSFileProtectionKey:NSFileProtectionCompleteUntilFirstUserAuthentication} error:error]) return nil;
  [root setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nil];
  NSData *data=[key dataUsingEncoding:NSUTF8StringEncoding]; unsigned char hash[CC_SHA256_DIGEST_LENGTH]; CC_SHA256(data.bytes,(CC_LONG)data.length,hash);
  NSMutableString *name=[NSMutableString new]; for(int i=0;i<CC_SHA256_DIGEST_LENGTH;i++) [name appendFormat:@"%02x",hash[i]];
  return [root URLByAppendingPathComponent:[name stringByAppendingString:@".json"]];
}
RCT_REMAP_METHOD(read, readKey:(NSString *)key resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSError *error=nil; NSURL *file=[self fileForKey:key error:&error];
  if(!file) {reject(@"STORAGE",@"Cannot read journal",nil);return;}
  NSString *value=[NSString stringWithContentsOfURL:file encoding:NSUTF8StringEncoding error:&error];
  if(error && error.code!=NSFileReadNoSuchFileError) reject(@"STORAGE",@"Cannot read journal",nil); else resolve(value ?: (id)[NSNull null]);
}
RCT_REMAP_METHOD(write, writeKey:(NSString *)key value:(NSString *)value resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSError *error=nil; NSURL *file=[self fileForKey:key error:&error];
  NSData *data=[value dataUsingEncoding:NSUTF8StringEncoding];
  if(!file || ![data writeToURL:file options:NSDataWritingAtomic | NSDataWritingFileProtectionCompleteUntilFirstUserAuthentication error:&error]) reject(@"STORAGE",@"Cannot save journal",nil); else resolve(nil);
}
RCT_REMAP_METHOD(remove, removeKey:(NSString *)key resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSError *error=nil; NSURL *file=[self fileForKey:key error:&error];
  if(!file) {reject(@"STORAGE",@"Cannot remove journal",nil);return;}
  BOOL success=[[NSFileManager defaultManager] removeItemAtURL:file error:&error];
  if(!success && error.code!=NSFileNoSuchFileError) reject(@"STORAGE",@"Cannot remove journal",nil); else resolve(nil);
}
@end

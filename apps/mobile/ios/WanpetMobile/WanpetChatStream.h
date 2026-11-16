#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
FOUNDATION_EXPORT NSString *WPChatStreamTrace(NSString *turnId);
@interface WPChatTimingLog : NSObject
- (instancetype)initWithURL:(NSURL *)url emit:(void (^)(NSString *json))emit;
- (void)record:(NSDictionary *)metadata completion:(void (^ _Nullable)(NSError * _Nullable error))completion;
@end
@interface WPSSELines : NSObject
- (BOOL)feed:(NSData *)data line:(void (^)(NSString *line))line error:(NSError * _Nullable * _Nullable)error;
@end

@interface WPChatStream : NSObject <NSURLSessionDataDelegate>
- (instancetype)initWithId:(NSString *)connectionId trace:(NSString *)trace request:(NSURLRequest *)request
             configuration:(NSURLSessionConfiguration *)configuration queue:(NSOperationQueue *)queue
             headerTimeout:(NSTimeInterval)headerTimeout idleTimeout:(NSTimeInterval)idleTimeout
                diagnostic:(void (^)(NSDictionary *metadata))diagnostic
                      emit:(void (^)(NSDictionary *event))emit complete:(void (^)(void))complete;
- (void)start;
- (void)close:(NSString *)reason;
@end
NS_ASSUME_NONNULL_END
